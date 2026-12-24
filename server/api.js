import express from 'express';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import { db, tx, log, getSetting, LEGACY_COLLEGE_NAMES } from './db.js';
import { signToken, requireAuth, requireAdmin, randomPassword } from './auth.js';
import { generate, candidatesFor, hasConflict, overlaps, dutyMap } from './distribution.js';
import { toExportUrl, fetchSheet, startAutoSync, appsScriptCode, checkScriptUrl, callSheetScript } from './sheets.js';
import crypto from 'node:crypto';
import {
  readSheet, readInvigilatorSheet, readExamWorkbook, str, parseBuilding, parseFloor, parseDate, parseTime, parseTimeRange, parseHallCode,
  toLatinDigits, buildWorkbook, HALL_COLUMNS, EXAM_COLUMNS,
} from './excel.js';

export const api = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in server's local time zone
const nowStamp = () => new Date().toLocaleString('sv-SE').slice(0, 16);
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ───────────────────────────── helpers ─────────────────────────────
function collegeByAbbr(abbr) {
  const v = str(abbr);
  if (!v) return null;
  return db.prepare('SELECT * FROM colleges WHERE abbr = ? COLLATE NOCASE').get(v)
    || db.prepare('SELECT * FROM colleges WHERE name = ? COLLATE NOCASE').get(v)
    || (v.length >= 4 ? db.prepare('SELECT * FROM colleges WHERE name LIKE ? COLLATE NOCASE').get(`%${v}%`) : null);
}
// Arabic-insensitive name matching (أ/إ/آ → ا, ة → ه, ى → ي, no diacritics)
const normName = (s) => str(s).toLowerCase().replace(/[\u064B-\u065F\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه')
  .replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();

function makeUsername(name) {
  const base = str(name).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, '').trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.');
  let u = base.length >= 3 ? base : 'inv';
  const exists = db.prepare('SELECT 1 FROM users WHERE username = ?');
  if (u === 'inv' || exists.get(u)) {
    let n = u === 'inv' ? 1 : 2;
    while (exists.get(`${u}${n}`)) n++;
    u = `${u}${n}`;
  }
  return u;
}

function createInvigilator(name, collegeId, username) {
  const r = db.prepare('INSERT INTO invigilators (name, college_id) VALUES (?, ?)').run(name, collegeId);
  const id = Number(r.lastInsertRowid);
  const uname = username && !db.prepare('SELECT 1 FROM users WHERE username = ?').get(username) ? username : makeUsername(name);
  const pw = randomPassword();
  db.prepare("INSERT INTO users (username, password_hash, role, invigilator_id, initial_password) VALUES (?, ?, 'user', ?, ?)")
    .run(uname, bcrypt.hashSync(pw, 10), id, pw);
  return id;
}

const EXAM_SELECT = `
  SELECT e.*, h.building, h.floor, h.number AS hall_number, h.capacity, h.kind AS hall_kind,
         c.abbr AS college_abbr, c.color AS college_color, c.name AS college_name
  FROM exams e JOIN halls h ON h.id = e.hall_id JOIN colleges c ON c.id = e.college_id`;

function attachAssignments(exams) {
  if (!exams.length) return exams;
  const rows = db.prepare(`
    SELECT a.*, i.name, i.rank, i.college_id AS inv_college_id, c.abbr, c.color
    FROM assignments a JOIN invigilators i ON i.id = a.invigilator_id JOIN colleges c ON c.id = i.college_id
    WHERE a.exam_id IN (${exams.map(() => '?').join(',')}) ORDER BY a.slot`).all(...exams.map((e) => e.id));
  const by = new Map(exams.map((e) => [e.id, []]));
  rows.forEach((r) => by.get(r.exam_id).push(r));
  return exams.map((e) => {
    const assignments = by.get(e.id);
    const warnings = [];
    const need = e.needed || 2;
    const parts = [];
    if (assignments.length < need) { warnings.push(`${need - assignments.length} invigilator slot(s) empty`); parts.push(['{n} invigilator slot(s) empty', { n: need - assignments.length }]); }
    if (!e.sheet_staffed && assignments.length && !assignments.some((a) => a.inv_college_id === e.college_id)) parts.push(['No {code} invigilator assigned', { code: e.college_abbr }]);
    if (!e.sheet_staffed && assignments.length && !assignments.some((a) => a.inv_college_id === e.college_id)) warnings.push(`No ${e.college_abbr} invigilator assigned`);
    return { ...e, assignments, warnings, warning_parts: parts };
  });
}

function ensureNoHallClash(hallId, date, start, end, ignoreExamId = null) {
  const clash = db.prepare('SELECT * FROM exams WHERE hall_id = ? AND date = ? AND id IS NOT ?').all(hallId, date, ignoreExamId)
    .find((e) => overlaps(e, { date, start_time: start, end_time: end }));
  if (clash) {
    const h = db.prepare('SELECT number FROM halls WHERE id = ?').get(hallId);
    throw new HttpError(409, `Hall ${h.number} already has an exam on ${date} ${clash.start_time}-${clash.end_time}.`);
  }
}

function validateExamInput({ date, start_time, end_time }) {
  if (!DATE_RE.test(date || '')) throw new HttpError(400, 'Valid date (YYYY-MM-DD) is required.');
  if (!TIME_RE.test(start_time || '') || !TIME_RE.test(end_time || '')) throw new HttpError(400, 'Start and end times must be HH:MM.');
  if (end_time <= start_time) throw new HttpError(400, 'End time must be after start time.');
}

function invName(id) { return db.prepare('SELECT name FROM invigilators WHERE id = ?').get(id)?.name || `#${id}`; }
function examLabel(examId) {
  const e = db.prepare(EXAM_SELECT + ' WHERE e.id = ?').get(examId);
  return e ? `${e.date} ${e.start_time}-${e.end_time} · Hall ${e.hall_number}` : `exam #${examId}`;
}

/** Rule checks when manually placing an invigilator into an exam. */
function checkPlacement(examId, invigilatorId, replacingAssignmentId, force) {
  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId);
  if (!exam) throw new HttpError(404, 'Exam not found');
  const inv = db.prepare('SELECT * FROM invigilators WHERE id = ?').get(invigilatorId);
  if (!inv) throw new HttpError(404, 'Invigilator not found');
  if (db.prepare('SELECT 1 FROM assignments WHERE exam_id = ? AND invigilator_id = ? AND id IS NOT ?').get(examId, invigilatorId, replacingAssignmentId))
    throw new HttpError(409, `${inv.name} is already assigned to this hall.`);
  const conflict = hasConflict(invigilatorId, exam, replacingAssignmentId);
  if (conflict) throw new HttpError(409, `${inv.name} is already assigned to an overlapping period (${conflict.date} ${conflict.start_time}-${conflict.end_time}).`);
  if (inv.college_id !== exam.college_id && !force) {
    const other = db.prepare(`SELECT 1 FROM assignments a JOIN invigilators i ON i.id = a.invigilator_id
      WHERE a.exam_id = ? AND a.id IS NOT ? AND i.college_id = ?`).get(examId, replacingAssignmentId, exam.college_id);
    if (!other) {
      const abbr = db.prepare('SELECT abbr FROM colleges WHERE id = ?').get(exam.college_id).abbr;
      throw new HttpError(409, `This hall would have no ${abbr} invigilator. At least one invigilator must belong to the hall's college.`, { needsForce: true });
    }
  }
  return { exam, inv };
}

// ───────────────────────────── auth ─────────────────────────────
const failed = new Map(); // username → { n, until } – slows down password guessing
function tooMany(key) {
  const f = failed.get(key);
  return f && f.n >= 8 && f.until > Date.now();
}
function noteFail(key) {
  const f = failed.get(key);
  if (!f || f.until < Date.now()) failed.set(key, { n: 1, until: Date.now() + 15 * 60000 });
  else f.n++;
}

api.post('/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const key = str(username).toLowerCase();
  if (tooMany(key)) return res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(str(username));
  if (!user || !bcrypt.compareSync(String(password || ''), user.password_hash)) {
    const reg = db.prepare('SELECT * FROM registrations WHERE username = ?').get(str(username));
    if (reg && bcrypt.compareSync(String(password || ''), reg.password_hash))
      return res.status(403).json({ error: 'Your registration is waiting for approval by the exams office.' });
    noteFail(key);
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  if (user.invigilator_id && !db.prepare('SELECT active FROM invigilators WHERE id = ?').get(user.invigilator_id)?.active)
    return res.status(403).json({ error: 'This account is disabled. Contact the exams office.' });
  failed.delete(key);
  db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(nowStamp(), user.id);
  res.json({ token: signToken(user), user: { id: user.id, username: user.username, role: user.role } });
});

// ── Self-registration: an invigilator claims their name from the uploaded list; the admin approves. ──
function unclaimedInvigilators() {
  return db.prepare(`SELECT i.id, i.name, i.rank, c.abbr, c.color FROM invigilators i JOIN colleges c ON c.id = i.college_id
    JOIN users u ON u.invigilator_id = i.id
    WHERE i.active = 1 AND u.last_login IS NULL AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.invigilator_id = i.id)
    ORDER BY i.name`).all();
}
api.get('/auth/register', (req, res) => res.json({ enabled: getSetting('self_registration') === '1' }));
api.post('/auth/register/search', (req, res) => {
  if (getSetting('self_registration') !== '1') throw new HttpError(403, 'Registration is closed.');
  const q = normName(req.body?.q);
  if (q.length < 2) return res.json([]);
  res.json(unclaimedInvigilators().filter((i) => normName(i.name).includes(q)).slice(0, 8));
});
api.post('/auth/register', (req, res) => {
  if (getSetting('self_registration') !== '1') throw new HttpError(403, 'Registration is closed.');
  const { invigilator_id, password, phone } = req.body || {};
  const username = str(req.body?.username).toLowerCase();
  if (!unclaimedInvigilators().some((i) => i.id === Number(invigilator_id)))
    throw new HttpError(409, 'This name already has an account or a pending registration. Contact the exams office.');
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new HttpError(400, 'Username: 3–30 English letters, numbers, dot, dash or underscore.');
  if (String(password || '').length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');
  const own = db.prepare('SELECT id FROM users WHERE invigilator_id = ?').get(invigilator_id);
  const taken = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if ((taken && taken.id !== own?.id) || db.prepare('SELECT 1 FROM registrations WHERE username = ?').get(username))
    throw new HttpError(409, 'This username is already taken. Choose another one.');
  db.prepare('INSERT INTO registrations (invigilator_id, username, password_hash, phone) VALUES (?, ?, ?, ?)')
    .run(Number(invigilator_id), username, bcrypt.hashSync(String(password), 10), str(phone).slice(0, 30));
  log('registered', { invigilatorId: Number(invigilator_id), detail: `Self-registration requested (username ${username})`, actor: username });
  res.json({ ok: true });
});

// ── Public schedule lookup: an invigilator finds their name (and college) and sees their schedule, no password. ──
const publicOn = () => getSetting('public_lookup') === '1';
api.get('/public/config', (req, res) => res.json({ enabled: publicOn(), sheetLink: getSetting('public_sheet_link') || '' }));
api.post('/public/search', (req, res) => {
  if (!publicOn()) throw new HttpError(403, 'Schedule lookup is turned off.');
  const q = normName(req.body?.q);
  const college = Number(req.body?.college_id) || null;
  if (q.length < 2) return res.json([]);
  const list = db.prepare(`SELECT i.id, i.name, i.rank, i.college_id, c.abbr, c.color, c.name AS college_name FROM invigilators i
    JOIN colleges c ON c.id = i.college_id WHERE i.active = 1 ORDER BY i.name`).all();
  res.json(list.filter((i) => normName(i.name).includes(q) && (!college || i.college_id === college)).slice(0, 15));
});
api.get('/public/colleges', (req, res) => {
  if (!publicOn()) throw new HttpError(403, 'Schedule lookup is turned off.');
  res.json(db.prepare('SELECT id, abbr, name, color FROM colleges ORDER BY id').all());
});
api.get('/public/schedule/:id', (req, res) => {
  if (!publicOn()) throw new HttpError(403, 'Schedule lookup is turned off.');
  const inv = db.prepare(`SELECT i.id, i.name, i.rank, c.abbr, c.color, c.name AS college_name FROM invigilators i
    JOIN colleges c ON c.id = i.college_id WHERE i.id = ? AND i.active = 1`).get(req.params.id);
  if (!inv) throw new HttpError(404, 'Not found');
  const rows = db.prepare(`
    SELECT a.status, a.committee, e.id AS exam_id, e.date, e.start_time, e.end_time, e.subject, h.number AS hall_number, h.kind AS hall_kind,
           c.abbr AS college_abbr, c.color AS college_color, c.name AS college_name
    FROM assignments a JOIN exams e ON e.id = a.exam_id JOIN halls h ON h.id = e.hall_id JOIN colleges c ON c.id = e.college_id
    WHERE a.invigilator_id = ? ORDER BY e.date, e.start_time`).all(inv.id);
  const co = db.prepare(`SELECT i.name, i.rank, c.abbr, c.color FROM assignments a JOIN invigilators i ON i.id = a.invigilator_id
    JOIN colleges c ON c.id = i.college_id WHERE a.exam_id = ? AND a.invigilator_id != ? AND (? IS NULL OR a.committee = ?) ORDER BY a.slot`);
  res.json({ invigilator: inv, today: today(), sheetLink: getSetting('public_sheet_link') || '',
    assignments: rows.map((r) => ({ ...r, co: co.all(r.exam_id, inv.id, r.committee, r.committee) })) });
});

api.use(requireAuth);

api.get('/me', (req, res) => {
  const inv = req.user.invigilator_id ? db.prepare(`SELECT i.*, c.abbr, c.color, c.name AS college_name FROM invigilators i
    JOIN colleges c ON c.id = i.college_id WHERE i.id = ?`).get(req.user.invigilator_id) : null;
  res.json({ user: req.user, invigilator: inv, today: today() });
});

api.post('/me/password', (req, res) => {
  const { current, next } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!bcrypt.compareSync(String(current || ''), u.password_hash)) throw new HttpError(400, 'Current password is incorrect');
  if (String(next || '').length < 6) throw new HttpError(400, 'New password must be at least 6 characters');
  db.prepare('UPDATE users SET password_hash = ?, initial_password = NULL WHERE id = ?').run(bcrypt.hashSync(next, 10), u.id);
  res.json({ ok: true });
});

// ───────────────────────── invigilator (own data only) ─────────────────────────
api.get('/me/schedule', (req, res) => {
  const invId = req.user.invigilator_id;
  if (!invId) return res.json({ assignments: [] });
  const rows = db.prepare(`
    SELECT a.id, a.slot, a.status, a.checked_at, a.committee, e.id AS exam_id, e.date, e.start_time, e.end_time, e.subject,
           h.building, h.floor, h.number AS hall_number, h.capacity, h.kind AS hall_kind,
           c.abbr AS college_abbr, c.color AS college_color, c.name AS college_name
    FROM assignments a JOIN exams e ON e.id = a.exam_id JOIN halls h ON h.id = e.hall_id JOIN colleges c ON c.id = e.college_id
    WHERE a.invigilator_id = ? ORDER BY e.date, e.start_time`).all(invId);
  const co = db.prepare(`SELECT i.name, i.rank, c.abbr, c.color FROM assignments a JOIN invigilators i ON i.id = a.invigilator_id
    JOIN colleges c ON c.id = i.college_id WHERE a.exam_id = ? AND a.invigilator_id != ? AND (? IS NULL OR a.committee = ?)`);
  const coAll = db.prepare(`SELECT i.name, i.rank, c.abbr, c.color FROM assignments a JOIN invigilators i ON i.id = a.invigilator_id
    JOIN colleges c ON c.id = i.college_id WHERE a.exam_id = ? AND a.invigilator_id != ? AND (? IS NULL OR a.committee = ?) ORDER BY a.slot`);
  const sameDay = getSetting('checkin_same_day_only') === '1';
  const t = today();
  res.json({
    today: t,
    sameDayOnly: sameDay,
    sheetLink: getSetting('public_sheet_link') || '',
    assignments: rows.map((r) => ({
      ...r,
      co_invigilator: co.get(r.exam_id, invId, r.committee, r.committee) || null,
      co_invigilators: coAll.all(r.exam_id, invId, r.committee, r.committee),
      can_confirm: r.status === 'not_checked' && (!sameDay || r.date === t),
    })),
  });
});

api.post('/me/assignments/:id/confirm', (req, res) => {
  const a = db.prepare('SELECT a.*, e.date FROM assignments a JOIN exams e ON e.id = a.exam_id WHERE a.id = ?').get(req.params.id);
  if (!a || a.invigilator_id !== req.user.invigilator_id) throw new HttpError(404, 'Assignment not found');
  if (a.status !== 'not_checked') throw new HttpError(400, `Attendance already recorded as ${a.status}.`);
  if (getSetting('checkin_same_day_only') === '1' && a.date !== today())
    throw new HttpError(400, 'Attendance can only be confirmed on the day of the exam.');
  db.prepare("UPDATE assignments SET status = 'present', checked_at = ? WHERE id = ?").run(nowStamp(), a.id);
  log('present', { examId: a.exam_id, invigilatorId: a.invigilator_id, detail: 'Self check-in confirmed', actor: req.user.username });
  res.json({ ok: true });
});

// ───────────────────────────── admin only below ─────────────────────────────
api.use(requireAdmin);

api.get('/settings', (req, res) => {
  res.json(Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value])));
});
api.put('/settings', (req, res) => {
  const allowed = ['checkin_same_day_only', 'self_registration', 'public_lookup'];
  for (const [k, v] of Object.entries(req.body || {})) if (allowed.includes(k))
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
  res.json({ ok: true });
});

// Dashboard stats
api.get('/stats', (req, res) => {
  const one = (sql, ...p) => db.prepare(sql).get(...p).n;
  const t = today();
  res.json({
    today: t,
    halls: one('SELECT COUNT(*) n FROM halls'),
    capacity: one('SELECT COALESCE(SUM(capacity),0) n FROM halls'),
    invigilators: one('SELECT COUNT(*) n FROM invigilators WHERE active = 1'),
    exams: one('SELECT COUNT(*) n FROM exams'),
    periods: one('SELECT COUNT(*) n FROM (SELECT DISTINCT date, start_time, end_time FROM exams)'),
    assignments: one('SELECT COUNT(*) n FROM assignments'),
    emptySlots: one('SELECT COALESCE(SUM(MAX(COALESCE(e.needed, 2) - (SELECT COUNT(*) FROM assignments a WHERE a.exam_id = e.id), 0)),0) n FROM exams e'),
    present: one("SELECT COUNT(*) n FROM assignments WHERE status = 'present'"),
    absent: one("SELECT COUNT(*) n FROM assignments WHERE status = 'absent'"),
    notChecked: one("SELECT COUNT(*) n FROM assignments WHERE status = 'not_checked'"),
    todayExams: one('SELECT COUNT(*) n FROM exams WHERE date = ?', t),
    pendingRegistrations: one('SELECT COUNT(*) n FROM registrations'),
    signedIn: one('SELECT COUNT(*) n FROM users u JOIN invigilators i ON i.id = u.invigilator_id WHERE i.active = 1 AND u.last_login IS NOT NULL'),
    dutyMarks: one('SELECT COUNT(*) n FROM duty_days'),
    todayAbsent: one("SELECT COUNT(*) n FROM assignments a JOIN exams e ON e.id = a.exam_id WHERE e.date = ? AND a.status = 'absent'", t),
    todayPresent: one("SELECT COUNT(*) n FROM assignments a JOIN exams e ON e.id = a.exam_id WHERE e.date = ? AND a.status = 'present'", t),
    todayNotChecked: one("SELECT COUNT(*) n FROM assignments a JOIN exams e ON e.id = a.exam_id WHERE e.date = ? AND a.status = 'not_checked'", t),
    byCollege: db.prepare(`SELECT c.id, c.abbr, c.color, c.name,
        (SELECT COUNT(*) FROM invigilators i WHERE i.college_id = c.id AND i.active = 1) AS invigilators,
        (SELECT COUNT(*) FROM exams e WHERE e.college_id = c.id) AS exams,
        (SELECT COUNT(*) FROM halls h WHERE h.college_id = c.id) AS halls
      FROM colleges c ORDER BY c.id`).all(),
    upcoming: db.prepare(`SELECT date, start_time, end_time, COUNT(*) AS exams FROM exams WHERE date >= ?
      GROUP BY date, start_time, end_time ORDER BY date, start_time LIMIT 6`).all(t),
  });
});

// Colleges
api.get('/colleges', (req, res) => res.json(db.prepare('SELECT * FROM colleges ORDER BY id').all()));
api.put('/colleges/:id', (req, res) => {
  const { name, abbr, color } = req.body || {};
  if (!str(name) || !str(abbr) || !/^#[0-9a-f]{6}$/i.test(color || '')) throw new HttpError(400, 'Name, abbreviation and a #RRGGBB color are required.');
  try {
    db.prepare('UPDATE colleges SET name = ?, abbr = ?, color = ? WHERE id = ?').run(str(name), str(abbr).toUpperCase(), color, req.params.id);
  } catch { throw new HttpError(409, 'That abbreviation is already used by another college.'); }
  res.json({ ok: true });
});

// Halls
api.get('/halls', (req, res) => {
  res.json(db.prepare(`SELECT h.*, c.abbr AS college_abbr, c.color AS college_color,
      (SELECT COUNT(*) FROM exams e WHERE e.hall_id = h.id) AS exam_count
    FROM halls h LEFT JOIN colleges c ON c.id = h.college_id ORDER BY h.number`).all());
});
const hallKey = (v) => toLatinDigits(str(v)).replace(/\s+/g, ' ').trim();
const hallByName = (name) => db.prepare('SELECT * FROM halls WHERE number = ? COLLATE NOCASE').get(hallKey(name));
function hallInput(b) {
  const number = hallKey(b.number);
  if (!number) throw new HttpError(400, 'Hall name is required.');
  const capacity = parseInt(b.capacity, 10) || 0;
  const code = parseHallCode(number);
  return { number, capacity, building: parseBuilding(b.building) || code?.building || null, floor: parseFloor(b.floor) || code?.floor || null,
    college_id: b.college_id ? Number(b.college_id) : null, kind: ['lecture', 'drawing'].includes(b.kind) ? b.kind : 'room' };
}
api.post('/halls', (req, res) => {
  const h = hallInput(req.body || {});
  if (hallByName(h.number)) throw new HttpError(409, `Hall ${h.number} already exists.`);
  try {
    const r = db.prepare('INSERT INTO halls (building, floor, number, capacity, college_id, kind) VALUES (?, ?, ?, ?, ?, ?)')
      .run(h.building, h.floor, h.number, h.capacity, h.college_id, h.kind);
    res.json({ id: Number(r.lastInsertRowid) });
  } catch { throw new HttpError(409, `Hall ${h.number} already exists.`); }
});
api.put('/halls/:id', (req, res) => {
  const h = hallInput(req.body || {});
  const other = hallByName(h.number);
  if (other && other.id !== Number(req.params.id)) throw new HttpError(409, `Hall ${h.number} already exists.`);
  try {
    db.prepare('UPDATE halls SET building = ?, floor = ?, number = ?, capacity = ?, college_id = ?, kind = ? WHERE id = ?')
      .run(h.building, h.floor, h.number, h.capacity, h.college_id, h.kind, req.params.id);
  } catch { throw new HttpError(409, `Hall ${h.number} already exists.`); }
  res.json({ ok: true });
});
api.delete('/halls/:id', (req, res) => {
  db.prepare('DELETE FROM halls WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// Invigilators
api.get('/invigilators', (req, res) => {
  const rows = db.prepare(`
    SELECT i.*, i.color AS excel_color, c.abbr, c.color, c.name AS college_name, u.username, u.initial_password, u.last_login,
      (SELECT r.id FROM registrations r WHERE r.invigilator_id = i.id) AS registration_id,
      (SELECT COUNT(*) FROM duty_days d WHERE d.invigilator_id = i.id) AS duty_days,
      (SELECT COUNT(*) FROM assignments a WHERE a.invigilator_id = i.id) AS committees,
      (SELECT COUNT(*) FROM assignments a WHERE a.invigilator_id = i.id AND a.status = 'present') AS present,
      (SELECT COUNT(*) FROM assignments a WHERE a.invigilator_id = i.id AND a.status = 'absent')
        + (SELECT COUNT(*) FROM attendance_log l WHERE l.invigilator_id = i.id AND l.action = 'replaced_absent') AS absent,
      (SELECT COUNT(*) FROM assignments a WHERE a.invigilator_id = i.id AND a.status = 'not_checked') AS not_checked
    FROM invigilators i JOIN colleges c ON c.id = i.college_id LEFT JOIN users u ON u.invigilator_id = i.id
    ORDER BY c.id, i.name`).all();
  res.json(rows);
});
api.get('/invigilators/:id/schedule', (req, res) => {
  const rows = db.prepare(`
    SELECT a.id, a.slot, a.status, a.checked_at, a.committee, e.id AS exam_id, e.date, e.start_time, e.end_time, e.subject,
           h.building, h.floor, h.number AS hall_number, h.kind AS hall_kind, c.abbr AS college_abbr, c.color AS college_color,
           (SELECT GROUP_CONCAT(i2.name, '، ') FROM assignments a2 JOIN invigilators i2 ON i2.id = a2.invigilator_id
              WHERE a2.exam_id = a.exam_id AND a2.id != a.id AND (a.committee IS NULL OR a2.committee = a.committee)) AS co_invigilator
    FROM assignments a JOIN exams e ON e.id = a.exam_id JOIN halls h ON h.id = e.hall_id JOIN colleges c ON c.id = e.college_id
    WHERE a.invigilator_id = ? ORDER BY e.date, e.start_time`).all(req.params.id);
  res.json(rows);
});
api.post('/invigilators', (req, res) => {
  const { name, college_id } = req.body || {};
  if (!str(name) || !college_id) throw new HttpError(400, 'Name and college are required.');
  const id = tx(() => createInvigilator(str(name), Number(college_id)));
  db.prepare("UPDATE invigilators SET origin = 'site' WHERE id = ?").run(id); // added by hand: never hidden by a sheet sync
  res.json({ id });
});
api.put('/invigilators/:id', (req, res) => {
  const { name, college_id, active, username } = req.body || {};
  if (!str(name) || !college_id) throw new HttpError(400, 'Name and college are required.');
  tx(() => {
    db.prepare('UPDATE invigilators SET name = ?, college_id = ?, active = ? WHERE id = ?')
      .run(str(name), Number(college_id), active === false || active === 0 ? 0 : 1, req.params.id);
    if (str(username)) {
      try { db.prepare('UPDATE users SET username = ? WHERE invigilator_id = ?').run(str(username), req.params.id); }
      catch { throw new HttpError(409, 'That username is already taken.'); }
    }
  });
  res.json({ ok: true });
});
api.delete('/invigilators/:id', (req, res) => {
  tx(() => {
    const name = invName(req.params.id);
    db.prepare('DELETE FROM invigilators WHERE id = ?').run(req.params.id);
    log('invigilator_deleted', { detail: `${name} deleted (all assignments removed)`, actor: req.user.username });
  });
  res.json({ ok: true });
});
api.post('/invigilators/:id/reset-password', (req, res) => {
  const pw = randomPassword();
  const r = db.prepare('UPDATE users SET password_hash = ?, initial_password = ? WHERE invigilator_id = ?')
    .run(bcrypt.hashSync(pw, 10), pw, req.params.id);
  if (!r.changes) throw new HttpError(404, 'No account for this invigilator');
  res.json({ password: pw });
});

// Exams
api.get('/exams', (req, res) => {
  const where = [], params = [];
  if (req.query.date) { where.push('e.date = ?'); params.push(req.query.date); }
  if (req.query.college_id) { where.push('e.college_id = ?'); params.push(req.query.college_id); }
  const exams = db.prepare(EXAM_SELECT + (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY e.date, e.start_time, h.number').all(...params);
  res.json(attachAssignments(exams));
});
api.post('/exams', (req, res) => {
  const b = req.body || {};
  validateExamInput(b);
  const hallIds = (Array.isArray(b.hall_ids) ? b.hall_ids : [b.hall_id]).filter(Boolean).map(Number);
  if (!hallIds.length) throw new HttpError(400, 'Select at least one hall.');
  const ids = tx(() => hallIds.map((hid) => {
    const hall = db.prepare('SELECT * FROM halls WHERE id = ?').get(hid);
    if (!hall) throw new HttpError(404, 'Hall not found');
    const collegeId = b.college_id === 'hall' || !b.college_id ? hall.college_id : Number(b.college_id);
    if (!collegeId) throw new HttpError(400, `Hall ${hall.number} has no default college – choose a college.`);
    ensureNoHallClash(hid, b.date, b.start_time, b.end_time);
    return Number(db.prepare('INSERT INTO exams (hall_id, college_id, subject, date, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)')
      .run(hid, collegeId, str(b.subject), b.date, b.start_time, b.end_time).lastInsertRowid);
  }));
  res.json({ ids });
});
api.put('/exams/:id', (req, res) => {
  const b = req.body || {};
  validateExamInput(b);
  const id = Number(req.params.id);
  tx(() => {
    const hallId = Number(b.hall_id), collegeId = Number(b.college_id);
    if (!hallId || !collegeId) throw new HttpError(400, 'Hall and college are required.');
    ensureNoHallClash(hallId, b.date, b.start_time, b.end_time, id);
    const newExam = { id, date: b.date, start_time: b.start_time, end_time: b.end_time };
    for (const a of db.prepare('SELECT * FROM assignments WHERE exam_id = ?').all(id)) {
      const c = hasConflict(a.invigilator_id, newExam, a.id);
      if (c) throw new HttpError(409, `${invName(a.invigilator_id)} would then overlap with another committee (${c.date} ${c.start_time}-${c.end_time}). Replace them first.`);
    }
    db.prepare('UPDATE exams SET hall_id = ?, college_id = ?, subject = ?, date = ?, start_time = ?, end_time = ? WHERE id = ?')
      .run(hallId, collegeId, str(b.subject), b.date, b.start_time, b.end_time, id);
  });
  res.json({ ok: true });
});
api.delete('/exams/:id', (req, res) => {
  db.prepare('DELETE FROM exams WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});
api.post('/exams/delete-period', (req, res) => {
  const { date, start_time, end_time } = req.body || {};
  const r = db.prepare('DELETE FROM exams WHERE date = ? AND start_time = ? AND end_time = ?').run(date, start_time, end_time);
  log('period_deleted', { detail: `Period ${date} ${start_time}-${end_time} deleted (${r.changes} exams)`, actor: req.user.username });
  res.json({ deleted: r.changes });
});
api.post('/exams/:id/use-sheet', wrap(async (req, res) => {
  db.prepare('UPDATE exams SET site_edited = 0 WHERE id = ?').run(req.params.id);
  log('use_sheet', { examId: Number(req.params.id), detail: `Hall set back to the Google Sheet – ${examLabel(req.params.id)}`, actor: req.user.username });
  if (getSetting('sheet_exam_url')) await runSheetSync({ kinds: ['exams'], prompt: 'never', actor: req.user.username });
  res.json({ ok: true });
}));
api.get('/exams/:id/candidates', (req, res) => {
  const r = candidatesFor(Number(req.params.id), req.query.replacing ? Number(req.query.replacing) : null);
  if (!r) throw new HttpError(404, 'Exam not found');
  res.json(r.candidates);
});

// Assignments
api.post('/assignments/generate', (req, res) => {
  const mode = req.body?.mode === 'all' ? 'all' : 'fill';
  res.json(generate(mode, req.user.username));
});
api.post('/assignments/clear', (req, res) => {
  const r = db.prepare('DELETE FROM assignments').run();
  log('cleared', { detail: `All assignments cleared (${r.changes})`, actor: req.user.username });
  res.json({ deleted: r.changes });
});
api.post('/assignments', (req, res) => {
  const { exam_id, invigilator_id, force } = req.body || {};
  const { inv } = checkPlacement(Number(exam_id), Number(invigilator_id), null, !!force);
  const used = db.prepare('SELECT slot FROM assignments WHERE exam_id = ?').all(exam_id).map((r) => r.slot);
  if (used.length >= 8) throw new HttpError(409, 'This hall already has 8 invigilators.');
  let slot = 1;
  while (used.includes(slot)) slot++;
  // big hall: put the new person in the first committee that has fewer than 2
  let committee = null;
  const kind = db.prepare('SELECT h.kind FROM exams e JOIN halls h ON h.id = e.hall_id WHERE e.id = ?').get(exam_id)?.kind;
  if (kind && kind !== 'room') {
    const counts = new Map(db.prepare('SELECT committee, COUNT(*) n FROM assignments WHERE exam_id = ? AND committee IS NOT NULL GROUP BY committee').all(exam_id).map((r) => [r.committee, r.n]));
    committee = [...counts].sort((x, y) => x[0] - y[0]).find(([, n]) => n < 2)?.[0] ?? (Math.max(0, ...counts.keys()) + 1);
  }
  db.prepare('INSERT INTO assignments (exam_id, invigilator_id, slot, committee) VALUES (?, ?, ?, ?)').run(exam_id, invigilator_id, slot, committee);
  db.prepare('UPDATE exams SET site_edited = 1 WHERE id = ? AND sheet_staffed = 1').run(exam_id);
  log('assigned', { examId: exam_id, invigilatorId: inv.id, detail: `Manually assigned to ${examLabel(exam_id)}`, actor: req.user.username });
  res.json({ ok: true });
});
// Replace the invigilator of an assignment (e.g. an absent one)
api.put('/assignments/:id', (req, res) => {
  const a = db.prepare('SELECT * FROM assignments WHERE id = ?').get(req.params.id);
  if (!a) throw new HttpError(404, 'Assignment not found');
  const { invigilator_id, force } = req.body || {};
  if (Number(invigilator_id) === a.invigilator_id) return res.json({ ok: true });
  const { inv } = checkPlacement(a.exam_id, Number(invigilator_id), a.id, !!force);
  tx(() => {
    const oldName = invName(a.invigilator_id);
    db.prepare("UPDATE assignments SET invigilator_id = ?, status = 'not_checked', checked_at = NULL, source = 'site' WHERE id = ?").run(inv.id, a.id);
    db.prepare('UPDATE exams SET site_edited = 1 WHERE id = ? AND sheet_staffed = 1').run(a.exam_id);
    log(a.status === 'absent' ? 'replaced_absent' : 'replaced', {
      examId: a.exam_id, invigilatorId: a.invigilator_id, actor: req.user.username,
      detail: `${oldName}${a.status === 'absent' ? ' (absent)' : ''} replaced by ${inv.name} – ${examLabel(a.exam_id)}`,
    });
    log('assigned', { examId: a.exam_id, invigilatorId: inv.id, detail: `Assigned as replacement for ${oldName} – ${examLabel(a.exam_id)}`, actor: req.user.username });
  });
  res.json({ ok: true });
});
api.delete('/assignments/:id', (req, res) => {
  const a = db.prepare('SELECT * FROM assignments WHERE id = ?').get(req.params.id);
  if (!a) throw new HttpError(404, 'Assignment not found');
  db.prepare('DELETE FROM assignments WHERE id = ?').run(a.id);
  db.prepare('UPDATE exams SET site_edited = 1 WHERE id = ? AND sheet_staffed = 1').run(a.exam_id);
  log('removed', { examId: a.exam_id, invigilatorId: a.invigilator_id, detail: `Removed from ${examLabel(a.exam_id)}`, actor: req.user.username });
  res.json({ ok: true });
});
api.put('/assignments/:id/status', (req, res) => {
  const { status } = req.body || {};
  if (!['present', 'absent', 'not_checked'].includes(status)) throw new HttpError(400, 'Invalid status');
  const a = db.prepare('SELECT * FROM assignments WHERE id = ?').get(req.params.id);
  if (!a) throw new HttpError(404, 'Assignment not found');
  db.prepare('UPDATE assignments SET status = ?, checked_at = ? WHERE id = ?').run(status, status === 'not_checked' ? null : nowStamp(), a.id);
  log(status, { examId: a.exam_id, invigilatorId: a.invigilator_id, detail: `Marked ${status.replace('_', ' ')} – ${examLabel(a.exam_id)}`, actor: req.user.username });
  res.json({ ok: true });
});

// Attendance history
api.get('/history', (req, res) => {
  const where = [], p = [];
  if (req.query.invigilator_id) { where.push('l.invigilator_id = ?'); p.push(req.query.invigilator_id); }
  if (req.query.action) { where.push('l.action = ?'); p.push(req.query.action); }
  res.json(db.prepare(`SELECT l.*, i.name AS invigilator_name, c.abbr, c.color FROM attendance_log l
    LEFT JOIN invigilators i ON i.id = l.invigilator_id LEFT JOIN colleges c ON c.id = i.college_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.id DESC LIMIT 500`).all(...p));
});

// ───────────────────────────── Excel import ─────────────────────────────
api.post('/import/halls', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'No file uploaded');
  const rows = await readSheet(req.file.buffer, req.file.originalname, HALL_COLUMNS, ['number']);
  const errors = [];
  let created = 0, updated = 0;
  tx(() => {
    if (req.body.mode === 'replace') db.exec('DELETE FROM halls');
    for (const r of rows) {
      const number = hallKey(r.number);
      if (!number) { errors.push(`Row ${r._row}: hall name missing`); continue; }
      const capacity = parseInt(toLatinDigits(str(r.capacity)), 10) || 0;
      let collegeId = null;
      if (str(r.college)) {
        const c = collegeByAbbr(r.college);
        if (!c) errors.push(`Row ${r._row}: unknown college "${str(r.college)}" (hall imported without college)`);
        else collegeId = c.id;
      }
      const code = parseHallCode(number);
      const building = parseBuilding(r.building) || code?.building || null, floor = parseFloor(r.floor) || code?.floor || null;
      const ex = hallByName(number);
      if (ex) {
        db.prepare('UPDATE halls SET capacity = COALESCE(NULLIF(?, 0), capacity), building = COALESCE(?, building), floor = COALESCE(?, floor), college_id = COALESCE(?, college_id) WHERE id = ?')
          .run(capacity, building, floor, collegeId, ex.id);
        updated++;
      } else {
        db.prepare('INSERT INTO halls (building, floor, number, capacity, college_id) VALUES (?, ?, ?, ?, ?)').run(building, floor, number, capacity, collegeId);
        created++;
      }
    }
    log('import_halls', { detail: `Hall map imported from ${req.file.originalname}: ${created} new, ${updated} updated`, actor: req.user.username });
  });
  res.json({ rows: rows.length, created, updated, errors });
}));

function hsl(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}
// Colour distance by hue first (a light blue in Excel should still match a strong blue college colour)
function hexDist(a, b) {
  const [h1, s1, l1] = hsl(a), [h2, s2, l2] = hsl(b);
  if (s1 < 0.12 || s2 < 0.12) return 400 + Math.abs(l1 - l2) * 100 + Math.abs(s1 - s2) * 100; // greys
  const dh = Math.min(Math.abs(h1 - h2), 360 - Math.abs(h1 - h2));
  return dh + Math.abs(s1 - s2) * 20;
}

/**
 * Invigilators list. Plain list (Name + College) or matrix (Name, then one column per day with 1 under the days they work).
 * The college comes from a College column or from the colour of the name cell. The first upload of a coloured file
 * returns needsColorMap so the admin can say which colour is which college; the answer is remembered.
 */
// prompt: 'always' (file upload: confirm colours every time), 'unmapped' (manual sync: only new colours), 'never' (auto sync)
async function importInvigilators(buffer, filename, { mode, colorMap: givenMap, applyColors, sheetName, prompt = 'always', actor, source }) {
  const sheet = await readInvigilatorSheet(buffer, filename, sheetName);
  const saved = JSON.parse(getSetting('color_map') || '{}');
  const colleges = db.prepare('SELECT * FROM colleges ORDER BY id').all();
  const unmapped = sheet.colors.filter((c) => !saved[c.key] || !colleges.some((x) => x.id === Number(saved[c.key])));
  const ask = !givenMap && (prompt === 'always' ? sheet.colors.length : prompt === 'unmapped' ? unmapped.length : 0);

  if (ask) {
    return ({
      needsColorMap: true, rowCount: sheet.rows.length, dates: sheet.dates,
      colors: sheet.colors.map((c) => {
        let guess = saved[c.key] && colleges.some((x) => x.id === saved[c.key]) ? saved[c.key] : null;
        if (!guess && c.hex) guess = colleges.reduce((best, x) => (!best || hexDist(c.hex, x.color) < hexDist(c.hex, best.color) ? x : best), null)?.id;
        return { ...c, guess: guess || null, saved: !!saved[c.key] };
      }),
    });
  }
  const colorMap = { ...saved, ...(givenMap || {}) };
  for (const k of Object.keys(colorMap)) if (!colorMap[k]) delete colorMap[k];

  const errors = [];
  let created = 0, updated = 0, marks = 0, leftList = 0;
  tx(() => {
    if (mode === 'replace') db.exec('DELETE FROM invigilators');
    const all = db.prepare('SELECT id, name, college_id FROM invigilators').all();
    // Two different people can share a name (in different colleges), so a person is matched by name + college.
    const byName = new Map();
    for (const i of all) { const k = normName(i.name); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(i); }
    const inFile = new Map();
    for (const r of sheet.rows) inFile.set(normName(r.name), (inFile.get(normName(r.name)) || 0) + 1);
    const delDay = db.prepare('DELETE FROM duty_days WHERE invigilator_id = ? AND date = ?');
    const addSlot = db.prepare('INSERT OR IGNORE INTO duty_days (invigilator_id, date, start_time, end_time) VALUES (?, ?, ?, ?)');
    const codeAliases = JSON.parse(getSetting('code_map') || '{}');
    const unknownCodes = new Map();
    // The sheet's legend ("كلية حاسبات | اخضر | CS") names colleges that still have a placeholder or default name.
    const defaultNames = new Set(LEGACY_COLLEGE_NAMES);
    for (const [code, name] of Object.entries(sheet.legend || {})) {
      const c = collegeByAbbr(code);
      if (c && (c.name === c.abbr || defaultNames.has(c.name))) db.prepare('UPDATE colleges SET name = ? WHERE id = ?').run(name, c.id);
    }
    const fullList = source === 'Google Sheet' || sheet.rows.length >= 50;
    if (fullList) db.exec('UPDATE invigilators SET listed = 0');
    if (source === 'Google Sheet') db.exec('UPDATE invigilators SET sheet_row = NULL');
    for (const r of sheet.rows) {
      const key = normName(r.name);
      let collegeId = null, missing = null;
      if (r.college) {
        collegeId = collegeByAbbr(r.college)?.id || Number(codeAliases[r.college.toUpperCase()]) || null;
        if (!collegeId) missing = 'code';
      } else if (r.color) {
        collegeId = colorMap[r.color] ? Number(colorMap[r.color]) : null;
        if (!collegeId) missing = 'color';
      } else missing = 'none';
      const same = byName.get(key) || [];
      // same name + same college = same person; a single person with that name (and one row in the file) = college changed
      let existing = same.find((i) => collegeId && i.college_id === collegeId)
        || (same.length === 1 && inFile.get(key) === 1 && (!collegeId || !same[0].sheetSeen) ? same[0] : null);
      if (!existing && collegeId) {
        // Someone first met in the exams schedule with a slightly different spelling ("داليا هشام" vs "داليا هشام م"):
        // the same person – keep their committees and give them this sheet's name.
        const variants = [`${key} م`, key.replace(/ م$/, ''), key.replace(/^م(?=\S{2})/, ''), key.replace(/^م(?=\S{2})/, '') + ' م'];
        for (const v of variants) {
          const hit = v !== key && (byName.get(v) || []).find((i) => i.college_id === collegeId && !i.sheetSeen
            && !db.prepare('SELECT listed FROM invigilators WHERE id = ?').get(i.id)?.listed && !inFile.get(v));
          if (hit) { db.prepare('UPDATE invigilators SET name = ? WHERE id = ?').run(r.name, hit.id); existing = hit; break; }
        }
      }
      if (missing && !existing) {
        if (missing === 'code') unknownCodes.set(r.college, (unknownCodes.get(r.college) || 0) + 1);
        else if (missing === 'color') errors.push(`Row ${r._row}: no college chosen for the colour of ${r.name}`);
        else errors.push(`Row ${r._row}: ${r.name} has no college column, no (code) in the name and no colour`);
        continue;
      }
      if (missing === 'code') unknownCodes.set(r.college, (unknownCodes.get(r.college) || 0) + 1);
      let id;
      if (existing) {
        id = existing.id;
        existing.sheetSeen = true;
        db.prepare('UPDATE invigilators SET college_id = COALESCE(?, college_id), color = COALESCE(?, color), active = 1 WHERE id = ?')
          .run(collegeId, r.color?.startsWith('#') ? r.color : null, id);
        updated++;
      } else {
        id = createInvigilator(r.name, collegeId, r.username);
        if (r.color?.startsWith('#')) db.prepare('UPDATE invigilators SET color = ? WHERE id = ?').run(r.color, id);
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push({ id, college_id: collegeId, sheetSeen: true });
        created++;
      }
      // The file is the source of truth for the days it contains.
      if (sheet.dates.length) db.prepare('UPDATE invigilators SET duty_limited = 1 WHERE id = ?').run(id);
      if (source === 'Google Sheet') db.prepare('UPDATE invigilators SET sheet_row = ?, origin = NULL WHERE id = ?').run(r._row, id);
      db.prepare('UPDATE invigilators SET rank = ?, listed = 1, origin = NULL, active = 1 WHERE id = ?').run(r.rank || null, id);
      for (const d of sheet.dates) delDay.run(id, d);
      for (const x of r.slots) { addSlot.run(id, x.date, x.start || '', x.end || ''); marks++; }
    }
    // People who left the list (resigned / renamed): hidden from the search and auto-assign once they have
    // no committee left from today on. Their past committees and attendance stay.
    leftList = 0;
    // everyone not in the list now (except people added by hand on the website)
    const notListed = fullList ? db.prepare("SELECT id FROM invigilators WHERE listed = 0 AND active = 1 AND COALESCE(origin, '') != 'site'").all().map((r) => r.id) : [];
    for (const id of notListed) {
      const p = db.prepare('SELECT listed, active FROM invigilators WHERE id = ?').get(id);
      if (!p || p.listed || !p.active) continue;
      const future = db.prepare('SELECT 1 FROM assignments a JOIN exams e ON e.id = a.exam_id WHERE a.invigilator_id = ? AND e.date >= ?').get(id, today());
      if (!future) { db.prepare('UPDATE invigilators SET active = 0 WHERE id = ?').run(id); leftList++; }
    }
    db.prepare("UPDATE settings SET value = ? WHERE key = 'color_map'").run(JSON.stringify(colorMap));
    if (source === 'Google Sheet') setSetting('inv_sheet_layout', JSON.stringify(sheet.layout));
    if (applyColors) {
      const done = new Set();
      for (const c of sheet.colors) {
        const cid = Number(colorMap[c.key]);
        if (cid && c.hex && !done.has(cid)) { db.prepare('UPDATE colleges SET color = ? WHERE id = ?').run(c.hex, cid); done.add(cid); }
      }
    }
    for (const [code, n] of unknownCodes) errors.push(`College code "${code}" (${n} people) is not linked to a college – sync / import the exam schedule first (it asks which college each code is), or set the code on Colleges & Settings`);
    log('import_invigilators', { detail: `Invigilators imported from ${source || filename}: ${created} new, ${updated} updated, ${marks} duty marks on ${sheet.dates.length} days`, actor });
  });
  return { rows: sheet.rows.length, created, updated, errors, dates: sheet.dates.length, periods: sheet.periods, byPeriod: sheet.byPeriod, marks, leftList };
}
api.post('/import/invigilators', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'No file uploaded');
  res.json(await importInvigilators(req.file.buffer, req.file.originalname, {
    mode: req.body.mode, colorMap: req.body.colorMap ? JSON.parse(req.body.colorMap) : undefined,
    applyColors: req.body.applyColors === '1', actor: req.user.username,
  }));
}));

/** Finds a hall by its name as written in the sheet (A301, B105 رسم, HALL 1 …), creating it the first time. */
function resolveHall(r, counters) {
  const number = hallKey(r.number);
  if (!number) throw new Error('hall name missing');
  const hall = hallByName(number);
  if (hall) return hall;
  const code = parseHallCode(number);
  const capacity = parseInt(toLatinDigits(str(r.capacity)), 10) || 0;
  const id = Number(db.prepare('INSERT INTO halls (building, floor, number, capacity) VALUES (?, ?, ?, ?)')
    .run(parseBuilding(r.building) || code?.building || null, parseFloor(r.floor) || code?.floor || null, number, capacity).lastInsertRowid);
  counters.halls++;
  return db.prepare('SELECT * FROM halls WHERE id = ?').get(id);
}

/** Exam places & times. Halls missing from the hall map are created automatically. */
// deleteMissing: the sheet is the source of truth – exams that are no longer in it are removed (only when every row was read fine)
async function importExams(buffer, filename, { defaultCollege, sheetName, deleteMissing, codeMap: givenCodes, codeNames, renameColleges, prompt = 'unmapped', actor, source }) {
  const book = await readExamWorkbook(buffer, filename, sheetName);
  const rows = book.rows;
  const errors = [...book.problems];
  const counters = { halls: 0 };
  let created = 0, skipped = 0, updatedN = 0, deleted = 0, deleteSkipped = false;
  const sheetStats = { staffed: 0, added: 0, removed: 0, peopleCreated: 0, keptOnSite: 0, fixedNames: 0 };

  // College codes the site doesn't know yet (e.g. H, L, V): ask once which college each one is.
  const savedCodes = JSON.parse(getSetting('code_map') || '{}');
  const colleges = db.prepare('SELECT * FROM colleges ORDER BY id').all();
  const known = (code) => collegeByAbbr(code) || (savedCodes[code.toUpperCase()] && colleges.find((c) => c.id === Number(savedCodes[code.toUpperCase()])));
  const allCodes = new Map();
  for (const r of rows) {
    const code = str(r.college).toUpperCase();
    if (!code) continue;
    const u = allCodes.get(code) || { code, count: 0, color: r._color || null };
    u.count++;
    allCodes.set(code, u);
  }
  const unknown = [...allCodes.values()].filter((u) => !known(u.code));
  if (unknown.length && !givenCodes && prompt !== 'never') {
    // Show every code (known ones pre-selected) so the admin can set up all colleges in one step.
    return {
      needsCodeMap: true, rowCount: rows.length, tabs: book.tabs.length,
      codes: [...allCodes.values()].sort((x, y) => y.count - x.count).map((u) => {
        const k = known(u.code);
        return { ...u, known: !!k, guess: k?.id || null, name: k?.name || '' };
      }),
    };
  }
  const codeMap = { ...savedCodes };
  for (const [k, v] of Object.entries(givenCodes || {})) if (Number(v)) codeMap[k.toUpperCase()] = Number(v);
  const collegeFor = (code) => collegeByAbbr(code)?.id || (codeMap[code.toUpperCase()] ? Number(codeMap[code.toUpperCase()]) : null);

  tx(() => {
    if (givenCodes) {
      setSetting('code_map', JSON.stringify(codeMap));
      if (renameColleges) {
        // Make the site's colleges use the sheet's codes and row colours.
        // Free the codes first so two colleges can swap codes without a clash.
        const entries = Object.entries(givenCodes).filter(([, id]) => Number(id));
        for (const [, id] of entries) db.prepare("UPDATE colleges SET abbr = '~' || id WHERE id = ?").run(Number(id));
        for (const [code, id] of entries) {
          const clash = db.prepare('SELECT id FROM colleges WHERE abbr = ? COLLATE NOCASE AND id != ?').get(code, id);
          if (clash) continue;
          const color = allCodes.get(code.toUpperCase())?.color;
          // no name typed for a brand-new code: use the code itself rather than keep an unrelated old name
          const name = str(codeNames?.[code]) || (unknown.some((u) => u.code === code.toUpperCase()) ? code.toUpperCase() : '');
          db.prepare('UPDATE colleges SET abbr = ?, color = COALESCE(?, color), name = COALESCE(?, name) WHERE id = ?')
            .run(code.toUpperCase(), color || null, name || null, Number(id));
        }
        // a college whose code was freed but not reassigned gets a readable placeholder
        for (const c of db.prepare("SELECT id FROM colleges WHERE abbr LIKE '~%'").all()) db.prepare('UPDATE colleges SET abbr = ? WHERE id = ?').run(`C${c.id}`, c.id);
      }
    }
    // Pass 1: read every row.
    const items = [];
    const unmatched = new Map();
    for (const r of rows) {
      const date = typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : parseDate(r.date);
      let start = parseTime(r.start_time), end = parseTime(r.end_time);
      if (!start || !end) {
        const range = parseTimeRange(r.time) || parseTimeRange(r.start_time) || parseTimeRange(`${str(r.start_time)} - ${str(r.end_time)}`);
        if (range) [start, end] = range;
      }
      if (!date) { errors.push(`Row ${r._row}: date "${str(r.date)}" not understood`); continue; }
      if (!start || !end || end <= start) { errors.push(`Row ${r._row}: time "${str(r.time || r.start_time)}" not understood (use e.g. 9:00-11:00)`); continue; }
      let hall;
      try { hall = resolveHall(r, counters); } catch (e) { errors.push(`Row ${r._row}: ${e.message}`); continue; }
      const code = str(r.college);
      const cid = code ? collegeFor(code) : null;
      if (code && !cid) { unmatched.set(code, (unmatched.get(code) || 0) + 1); continue; }
      const collegeId = cid || hall.college_id || Number(defaultCollege) || null;
      if (!collegeId) { errors.push(`Row ${r._row}: no college – add a College column, set the hall's college, or choose a default college before importing`); continue; }
      items.push({ row: r._row, hall, date, start, end, collegeId, subject: str(r.subject), key: `${hall.id}|${date}|${start}|${end}`,
        people: r.people || [], notes: r.notes || [], hasPeopleColumns: !!r.hasPeopleColumns, students: r.students ?? null, needed: r.needed ?? null });
    }
    for (const [code, n] of unmatched) errors.push(`College code "${code}" (${n} rows) is not linked to a college – click Sync now / Import to choose its college`);
    // Pass 2 (sheet = source of truth): remove exams that are no longer in the sheet, before adding,
    // so an exam whose time was changed in the sheet moves instead of clashing with its old time.
    if (deleteMissing) {
      if (errors.length || !items.length) deleteSkipped = true; // never delete on a partly-unreadable sheet
      else {
        const keep = new Set(items.map((i) => i.key));
        for (const e of db.prepare('SELECT id, hall_id, date, start_time, end_time FROM exams WHERE date >= ?').all(today())) {
          if (!keep.has(`${e.hall_id}|${e.date}|${e.start_time}|${e.end_time}`)) { db.prepare('DELETE FROM exams WHERE id = ?').run(e.id); deleted++; }
        }
      }
    }
    // Invigilators named in the sheet ("خالد السيد (H)") → people in the site, matched by name + college.
    // People from the invigilators sheet (sheet_row set) always win over spellings met only in the schedule.
    const listed = new Map(), others = new Map(), rankOf = new Map();
    for (const i of db.prepare('SELECT id, name, college_id, listed, rank FROM invigilators').all()) {
      (i.listed ? listed : others).set(`${normName(i.name)}|${i.college_id}`, i.id);
      rankOf.set(i.id, i.rank);
    }
    const unknownPeopleCodes = new Map();
    // names that appear in the schedule NOT right after another person in the same cell (so no glued "م" is possible)
    const writtenAlone = new Set();
    for (const it of items) {
      let lastCell = null;
      for (const p of it.people) {
        if (p.cell !== lastCell) { const cid = collegeFor(p.code); if (cid) writtenAlone.add(`${normName(p.name)}|${cid}`); }
        lastCell = p.cell;
      }
    }
    const personId = (p, prev) => {
      const cid = collegeFor(p.code);
      if (!cid) { unknownPeopleCodes.set(p.code, (unknownPeopleCodes.get(p.code) || 0) + 1); return null; }
      const n = normName(p.name);
      const k = (v) => `${v}|${cid}`;
      if (listed.has(k(n))) return listed.get(k(n));
      // Typing slips: the "م" after a name missing or added …
      for (const v of [`${n} م`, n.replace(/ م$/, '')]) if (v !== n && listed.has(k(v))) { sheetStats.fixedNames++; return listed.get(k(v)); }
      // … or the rank "م" of the previous person glued to this name ("… (L)مهنا" = "… (L) م" + "هنا"):
      // only when the previous person is an assistant lecturer in the invigilators sheet and the cell didn't show it.
      if (prev && /^م\S{2}/.test(n) && rankOf.get(prev.id) === 'assistant' && !prev.rank && !listed.has(k(n))) {
        const v = n.slice(1);
        if (listed.has(k(v))) { sheetStats.fixedNames++; return listed.get(k(v)); }
        // not in the invigilators list, but written correctly elsewhere in the schedule ("ريم محمد (ART)")
        if (writtenAlone.has(k(v))) { sheetStats.fixedNames++; return personId({ ...p, name: v }, null); }
      }
      if (others.has(k(n))) return others.get(k(n));
      const id = createInvigilator(p.name, cid);
      db.prepare("UPDATE invigilators SET origin = 'schedule', rank = ? WHERE id = ?").run(p.rank || null, id);
      others.set(k(n), id);
      rankOf.set(id, p.rank || null);
      sheetStats.peopleCreated++;
      return id;
    };
    // The exams office already placed invigilators in the sheet → the site shows exactly that
    // (unless the hall was changed on the website: then the website's version is kept).
    const placeFromSheet = (examId, it) => {
      db.prepare('UPDATE exams SET students = ?, needed = ?, note = ? WHERE id = ?').run(it.students, it.needed, it.notes.join('، ') || null, examId);
      if (!it.hasPeopleColumns) return;
      const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId);
      // the sheet has invigilator columns → this hall is managed by the sheet (even if the office left it empty)
      db.prepare('UPDATE exams SET sheet_staffed = 1 WHERE id = ?').run(examId);
      if (exam.site_edited) { if (it.people.length) sheetStats.keptOnSite++; return; }
      // Big hall (lecture theatre / big drawing hall): each cell = one committee ("لجنه 1، لجنه 2 …").
      let hall = db.prepare('SELECT id, number, kind FROM halls WHERE id = ?').get(exam.hall_id);
      if (hall.kind === 'room' && it.people.some((p) => it.people.filter((q) => q.cell === p.cell).length >= 2)) {
        const kind = /^HALL\b/i.test(hall.number.trim()) ? 'drawing' : 'lecture';
        db.prepare('UPDATE halls SET kind = ? WHERE id = ?').run(kind, hall.id);
        hall = { ...hall, kind };
      }
      const big = hall.kind !== 'room';
      const ids = [], committeeOf = new Map();
      let prev = null, prevCell = null;
      for (const p of it.people) {
        if (p.cell !== prevCell) { prev = null; prevCell = p.cell; } // a glued "م" never crosses cells
        const id = personId(p, prev);
        if (id && !ids.includes(id)) { ids.push(id); committeeOf.set(id, big ? p.cell : null); }
        prev = id ? { id, name: p.name, rank: p.rank } : null;
      }
      for (const a of db.prepare('SELECT id, invigilator_id, committee FROM assignments WHERE exam_id = ?').all(examId)) {
        if (committeeOf.has(a.invigilator_id) && (a.committee ?? null) !== committeeOf.get(a.invigilator_id))
          db.prepare('UPDATE assignments SET committee = ? WHERE id = ?').run(committeeOf.get(a.invigilator_id), a.id);
      }
      const cur = db.prepare('SELECT * FROM assignments WHERE exam_id = ? ORDER BY slot').all(examId);
      for (const a of cur) {
        // not changed on the website → the hall is exactly as in the sheet (also when the office left it empty)
        if (!ids.includes(a.invigilator_id)) { db.prepare('DELETE FROM assignments WHERE id = ?').run(a.id); sheetStats.removed++; }
      }
      const kept = cur.filter((a) => ids.includes(a.invigilator_id));
      const usedSlots = new Set(kept.map((a) => a.slot));
      let slot = 1;
      for (const id of ids) {
        if (kept.some((a) => a.invigilator_id === id)) continue;
        while (usedSlots.has(slot)) slot++;
        db.prepare("INSERT INTO assignments (exam_id, invigilator_id, slot, source, committee) VALUES (?, ?, ?, 'sheet', ?)").run(examId, id, slot, committeeOf.get(id));
        usedSlots.add(slot);
        sheetStats.added++;
      }
      if (ids.length) sheetStats.staffed++;
    };
    // Pass 3: add new exams, update subject / college of existing ones, place the sheet's invigilators.
    for (const it of items) {
      const ex = db.prepare('SELECT * FROM exams WHERE hall_id = ? AND date = ? AND start_time = ? AND end_time = ?').get(it.hall.id, it.date, it.start, it.end);
      if (ex) {
        if (ex.college_id !== it.collegeId || (it.subject && ex.subject !== it.subject)) {
          db.prepare('UPDATE exams SET college_id = ?, subject = ? WHERE id = ?').run(it.collegeId, it.subject || ex.subject, ex.id);
          updatedN++;
        } else skipped++;
        placeFromSheet(ex.id, it);
        continue;
      }
      try { ensureNoHallClash(it.hall.id, it.date, it.start, it.end); }
      catch (e) { errors.push(`Row ${it.row}: ${e.message}`); continue; }
      const newId = Number(db.prepare('INSERT INTO exams (hall_id, college_id, subject, date, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)')
        .run(it.hall.id, it.collegeId, it.subject, it.date, it.start, it.end).lastInsertRowid);
      placeFromSheet(newId, it);
      created++;
    }
    for (const [code, n] of unknownPeopleCodes) errors.push(`College code "${code}" of ${n} invigilator name(s) in the schedule is not linked to a college`);
    // people that were only created for a spelling in the schedule and no longer have any committee
    db.prepare(`DELETE FROM invigilators WHERE origin = 'schedule' AND listed = 0
      AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.invigilator_id = invigilators.id)
      AND NOT EXISTS (SELECT 1 FROM users u WHERE u.invigilator_id = invigilators.id AND u.last_login IS NOT NULL)`).run();
    log('import_exams', { detail: `Exam places & times imported from ${source || filename}: ${created} new, ${updatedN} updated${deleted ? `, ${deleted} removed (no longer in the sheet)` : ''}${counters.halls ? `, ${counters.halls} new halls` : ''}`, actor });
  });
  return { rows: rows.length, tabs: book.tabs.length, created, updated: updatedN, skipped, deleted, deleteSkipped, hallsCreated: counters.halls, errors, sheet: sheetStats };
}
api.post('/import/exams', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'No file uploaded');
  res.json(await importExams(req.file.buffer, req.file.originalname, {
    defaultCollege: Number(req.body.default_college_id) || null, actor: req.user.username,
    codeMap: req.body.codeMap ? JSON.parse(req.body.codeMap) : undefined, renameColleges: req.body.renameColleges === '1',
    codeNames: req.body.codeNames ? JSON.parse(req.body.codeNames) : undefined,
  }));
}));

// ───────────────────────────── Google Sheets links ─────────────────────────────
const SHEET_KEYS = ['sheet_inv_url', 'sheet_inv_tab', 'sheet_exam_url', 'sheet_exam_tab', 'sheet_auto_minutes', 'sheet_script_url', 'sheet_auto_assign',
  'sheet_delete_missing', 'sheet_exam_default_college', 'public_sheet_link'];
const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v ?? ''));
const sheetStatus = () => JSON.parse(getSetting('sheet_status') || '{}');

/** Downloads the configured Google Sheet(s) and imports them. Records the outcome per sheet. */
async function runSheetSync({ kinds = ['exams', 'invigilators'], colorMap, applyColors, codeMap, codeNames, renameColleges, prompt = 'never', actor = 'auto-sync' } = {}) {
  const out = {};
  for (const kind of kinds) {
    const url = getSetting(kind === 'invigilators' ? 'sheet_inv_url' : 'sheet_exam_url');
    if (!url) continue;
    const tab = getSetting(kind === 'invigilators' ? 'sheet_inv_tab' : 'sheet_exam_tab') || undefined;
    const status = { at: nowStamp(), ok: false };
    try {
      const buf = await fetchSheet(url);
      const r = kind === 'invigilators'
        ? await importInvigilators(buf, 'sheet.xlsx', { colorMap, applyColors, sheetName: tab, prompt, actor, source: 'Google Sheet' })
        : await importExams(buf, 'sheet.xlsx', {
          sheetName: tab, actor, source: 'Google Sheet', deleteMissing: getSetting('sheet_delete_missing') === '1', codeMap, codeNames, renameColleges, prompt,
          defaultCollege: Number(getSetting('sheet_exam_default_college')) || null,
        });
      out[kind] = r;
      if (r.needsColorMap || r.needsCodeMap) {
        // auto-sync cannot ask; manual sync shows the dialog and calls again
        status.message = r.needsCodeMap ? 'New college codes in the sheet need a college – click "Sync now" to choose.' : 'New colours in the sheet need a college – click "Sync now" to choose.';
        status.parts = [[status.message, {}]];
        if (prompt !== 'never') return out;
      } else {
        status.ok = true;
        // parts: [text, values] – the page translates each part (Arabic / English)
        status.parts = kind === 'invigilators'
          ? [['{n} people', { n: r.rows }], ['{n} new', { n: r.created }], r.byPeriod ? ['{a} duty marks in {b} periods', { a: r.marks, b: r.periods }] : ['{n} duty marks', { n: r.marks }],
            r.leftList && ['{n} no longer in the list (hidden)', { n: r.leftList }]].filter(Boolean)
          : [r.tabs > 1 && ['{n} tabs', { n: r.tabs }], ['{n} rows', { n: r.rows }], ['{n} new exams', { n: r.created }],
            r.updated && ['{n} updated', { n: r.updated }], r.deleted && ['{n} removed', { n: r.deleted }],
            r.hallsCreated && ['{n} new halls', { n: r.hallsCreated }],
            r.sheet?.staffed && ['{n} halls staffed from the sheet', { n: r.sheet.staffed }],
            r.sheet?.added && ['{n} invigilator places added', { n: r.sheet.added }],
            r.sheet?.removed && ['{n} removed', { n: r.sheet.removed }],
            r.sheet?.keptOnSite && ['{n} halls kept as edited on the website', { n: r.sheet.keptOnSite }],
            r.deleteSkipped && ['nothing removed because some rows had problems', {}]].filter(Boolean);
        status.message = status.parts.map(([k, v]) => k.replace(/\{(\w+)\}/g, (m, x) => v[x])).join(' · ');
        status.errors = r.errors.slice(0, 10);
        status.errorCount = r.errors.length;
      }
    } catch (e) {
      status.message = e.message;
      out[kind] = { fatal: e.message };
    }
    setSetting('sheet_status', JSON.stringify({ ...sheetStatus(), [kind]: status }));
  }
  // First sync: the schedule was read before the invigilators sheet → read it again so names match the sheet's people.
  if (out.exams?.sheet?.peopleCreated && out.invigilators && !out.invigilators.fatal && kinds.includes('exams')) {
    const url = getSetting('sheet_exam_url');
    try {
      const again = await importExams(await fetchSheet(url), 'sheet.xlsx', { sheetName: getSetting('sheet_exam_tab') || undefined, actor, source: 'Google Sheet',
        deleteMissing: getSetting('sheet_delete_missing') === '1', defaultCollege: Number(getSetting('sheet_exam_default_college')) || null, prompt: 'never' });
      out.exams.sheet = { ...again.sheet, staffed: again.sheet.staffed };
    } catch (e) { console.error('second schedule pass failed:', e.message); }
  }
  // New halls / new duty marks: fill the empty invigilator slots right away (existing assignments are kept).
  if (getSetting('sheet_auto_assign') === '1' && Object.values(out).some((r) => r && !r.fatal && !r.needsCodeMap && !r.needsColorMap)) {
    const empty = db.prepare('SELECT COALESCE(SUM(2 - (SELECT COUNT(*) FROM assignments a WHERE a.exam_id = e.id)), 0) n FROM exams e').get().n;
    if (empty > 0) {
      const g = generate('fill', actor);
      out.assigned = g;
      const parts = [['{n} empty invigilator slots filled automatically', { n: g.created }], g.warningCount && ['{n} halls need attention', { n: g.warningCount }]].filter(Boolean);
      setSetting('sheet_status', JSON.stringify({ ...sheetStatus(), assign: { at: nowStamp(), ok: true, parts,
        message: parts.map(([k, v]) => k.replace(/\{(\w+)\}/g, (m, x) => v[x])).join(' · ') } }));
    }
  }
  return out;
}
startAutoSync(() => getSetting('sheet_auto_minutes'), () => runSheetSync());

api.get('/sheets', (req, res) => {
  const defaults = { sheet_auto_minutes: '0', sheet_delete_missing: '0', sheet_auto_assign: '0' };
  res.json({ ...Object.fromEntries(SHEET_KEYS.map((k) => [k, getSetting(k) || defaults[k] || ''])), status: sheetStatus() });
});
api.put('/sheets', (req, res) => {
  const b = req.body || {};
  for (const k of ['sheet_inv_url', 'sheet_exam_url']) {
    if (str(b[k])) { try { toExportUrl(b[k]); } catch (e) { throw new HttpError(400, `${k === 'sheet_inv_url' ? 'Invigilators' : 'Exams'} sheet: ${e.message}`); } }
  }
  if (str(b.public_sheet_link) && !/^https:\/\//i.test(str(b.public_sheet_link))) throw new HttpError(400, 'The link for invigilators must start with https://');
  if ('sheet_auto_minutes' in b && !['', '0', '1', '5', '15', '30', '60', '180'].includes(String(b.sheet_auto_minutes))) throw new HttpError(400, 'Invalid auto-sync interval');
  if (str(b.sheet_script_url)) { try { b.sheet_script_url = checkScriptUrl(b.sheet_script_url); } catch (e) { throw new HttpError(400, e.message); } }
  for (const k of SHEET_KEYS) if (k in b) setSetting(k, str(b[k]));
  res.json({ ok: true });
});
api.post('/sheets/sync', wrap(async (req, res) => {
  const { kind = 'all', colorMap, applyColors, codeMap, codeNames, renameColleges } = req.body || {};
  const kinds = kind === 'all' ? ['exams', 'invigilators'] : [kind];
  if (!kinds.some((k) => getSetting(k === 'invigilators' ? 'sheet_inv_url' : 'sheet_exam_url'))) throw new HttpError(400, 'Save a Google Sheet link first.');
  const results = await runSheetSync({ kinds, colorMap, applyColors: !!applyColors, codeMap, codeNames, renameColleges: !!renameColleges, prompt: 'unmapped', actor: req.user.username });
  res.json({ results, status: sheetStatus() });
}));

/** The Apps Script code to paste into the invigilators sheet (with this website's secret token). */
api.get('/sheets/script', (req, res) => {
  let token = getSetting('sheet_script_token');
  if (!token) { token = crypto.randomBytes(18).toString('hex'); setSetting('sheet_script_token', token); }
  res.json({ code: appsScriptCode(token) });
});
api.post('/sheets/script/test', wrap(async (req, res) => {
  const url = str(req.body?.url) || getSetting('sheet_script_url');
  if (!url) throw new HttpError(400, 'Paste the Web app URL first.');
  try {
    const r = await callSheetScript(url, { token: getSetting('sheet_script_token'), action: 'ping' });
    if (!r.ok) throw new Error(r.error || 'The script answered with an error.');
    res.json({ ok: true, tabs: r.tabs || [] });
  } catch (e) { throw new HttpError(502, e.message); }
}));

/**
 * Writes duty-mark changes into the Google Sheet (when the two-way script is set up), BEFORE they are saved here,
 * so the next sync reads the same thing back. changes: [{ inv: {id, name, sheet_row}, date, start, end, on }]
 */
async function writeMarksToSheet(changes, retried = false) {
  const url = getSetting('sheet_script_url');
  const layout = JSON.parse(getSetting('inv_sheet_layout') || 'null');
  if (!url || !layout || !getSetting('sheet_inv_url')) return { skipped: true };
  const colFor = (date, start, end) => layout.cols.find((c) => c.date === date && (!c.start || !start || (c.start < end && start < c.end)))?.col;
  const writes = [];
  for (const ch of changes) {
    if (!ch.inv.sheet_row) continue; // person added on the website only – nothing to write
    const col = colFor(ch.date, ch.start, ch.end);
    if (col) writes.push({ row: ch.inv.sheet_row, col, value: ch.on ? 1 : '', name: ch.inv.name, id: ch.inv.id });
  }
  if (!writes.length) return { written: 0 };
  let r;
  try {
    r = await callSheetScript(url, { token: getSetting('sheet_script_token'), tab: layout.tab, nameCol: layout.nameCol, writes });
  } catch (e) { throw new HttpError(502, `Not saved – could not write to the Google Sheet: ${e.message}`); }
  if (r.moved?.length && !retried) {
    // Rows were moved in the sheet since the last sync: read the sheet again, then retry those people.
    await runSheetSync({ kinds: ['invigilators'], prompt: 'never', actor: 'auto-sync' });
    const ids = new Set(r.moved.map((m) => writes.find((w) => w.row === m.row && w.name === m.name)?.id));
    const again = changes.filter((ch) => ids.has(ch.inv.id))
      .map((ch) => ({ ...ch, inv: db.prepare('SELECT id, name, sheet_row FROM invigilators WHERE id = ?').get(ch.inv.id) }));
    return writeMarksToSheet(again, true);
  }
  if (!r.ok) throw new HttpError(502, `Not saved – the Google Sheet did not accept the change${r.error ? `: ${r.error}` : r.moved?.length ? ` (${r.moved.map((m) => m.name).join(', ')} not found in the expected row)` : ''}.`);
  return r;
}

// ───────────────────────────── duty days (who works which day) ─────────────────────────────
// Duty grid: one column per exam period (date + time); marks may be per period or for a whole day.
api.get('/duty', (req, res) => {
  const exams = db.prepare('SELECT id, date, start_time, end_time FROM exams ORDER BY date, start_time').all();
  const marks = db.prepare('SELECT invigilator_id, date, start_time, end_time FROM duty_days').all();
  const key = (d, s, e) => `${d}|${s}|${e}`;
  const periods = new Map();
  for (const e of exams) {
    const k = key(e.date, e.start_time, e.end_time);
    if (!periods.has(k)) periods.set(k, { key: k, date: e.date, start: e.start_time, end: e.end_time, exams: 0 });
    periods.get(k).exams++;
  }
  // periods that only exist in the duty sheet (e.g. a day without exams yet)
  for (const m of marks) {
    if (!m.start_time) { if (![...periods.values()].some((p) => p.date === m.date)) periods.set(key(m.date, '', ''), { key: key(m.date, '', ''), date: m.date, start: '', end: '', exams: 0 }); continue; }
    if (![...periods.values()].some((p) => p.date === m.date && p.start < m.end_time && m.start_time < p.end)) {
      const k = key(m.date, m.start_time, m.end_time);
      periods.set(k, { key: k, date: m.date, start: m.start_time, end: m.end_time, exams: 0 });
    }
  }
  const list = [...periods.values()].sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start));
  const covers = (m, p) => m.date === p.date && (!m.start_time || !p.start || (m.start_time < p.end && p.start < m.end_time));
  const invs = db.prepare(`SELECT i.id, i.name, i.rank, i.college_id, i.duty_limited, i.color AS excel_color, c.abbr, c.color, u.last_login
    FROM invigilators i JOIN colleges c ON c.id = i.college_id LEFT JOIN users u ON u.invigilator_id = i.id
    WHERE i.active = 1 ORDER BY c.id, i.name`).all();
  const marksBy = new Map();
  for (const m of marks) { if (!marksBy.has(m.invigilator_id)) marksBy.set(m.invigilator_id, []); marksBy.get(m.invigilator_id).push(m); }
  const asg = db.prepare('SELECT a.invigilator_id, a.status, e.date, e.start_time, e.end_time FROM assignments a JOIN exams e ON e.id = a.exam_id').all();
  const out = invs.map((i) => {
    const mine = marksBy.get(i.id) || [];
    const cells = {};
    for (const p of list) {
      const duty = mine.some((m) => covers(m, p));
      if (duty) cells[p.key] = { duty: true, committees: 0, present: 0, absent: 0, pending: 0 };
    }
    return { ...i, marks: mine.length, unavailable: !!i.duty_limited && !mine.length, cells };
  });
  const byId = new Map(out.map((i) => [i.id, i]));
  for (const a of asg) {
    const inv = byId.get(a.invigilator_id);
    if (!inv) continue;
    const p = list.find((x) => x.date === a.date && x.start === a.start_time && x.end === a.end_time);
    if (!p) continue;
    const c = inv.cells[p.key] || (inv.cells[p.key] = { duty: false, committees: 0, present: 0, absent: 0, pending: 0 });
    c.committees++;
    c[a.status === 'not_checked' ? 'pending' : a.status]++;
  }
  for (const p of list) {
    p.need = p.exams * 2;
    p.marked = out.filter((i) => i.cells[p.key]?.duty).length;
  }
  res.json({ periods: list, invigilators: out, sheetLinked: !!getSetting('sheet_inv_url'), writeBack: !!(getSetting('sheet_script_url') && getSetting('inv_sheet_layout')) });
});
api.put('/duty', wrap(async (req, res) => {
  const { invigilator_id, date, start = '', end = '', on } = req.body || {};
  if (!DATE_RE.test(date || '')) throw new HttpError(400, 'Invalid date');
  const inv = db.prepare('SELECT id, name, sheet_row FROM invigilators WHERE id = ?').get(invigilator_id);
  if (!inv) throw new HttpError(404, 'Invigilator not found');
  const sheet = await writeMarksToSheet([{ inv, date, start, end, on }]);
  tx(() => {
    const whole = db.prepare("SELECT 1 FROM duty_days WHERE invigilator_id = ? AND date = ? AND start_time = ''").get(invigilator_id, date);
    if (on) {
      if (!whole) db.prepare('INSERT OR IGNORE INTO duty_days (invigilator_id, date, start_time, end_time) VALUES (?, ?, ?, ?)').run(invigilator_id, date, start, end);
    } else if (whole && start) {
      // unmark one period of a whole-day mark: keep the day's other periods
      db.prepare("DELETE FROM duty_days WHERE invigilator_id = ? AND date = ? AND start_time = ''").run(invigilator_id, date);
      for (const p of db.prepare('SELECT DISTINCT start_time, end_time FROM exams WHERE date = ?').all(date)) {
        if (!(p.start_time < end && start < p.end_time))
          db.prepare('INSERT OR IGNORE INTO duty_days (invigilator_id, date, start_time, end_time) VALUES (?, ?, ?, ?)').run(invigilator_id, date, p.start_time, p.end_time);
      }
    } else {
      db.prepare(`DELETE FROM duty_days WHERE invigilator_id = ? AND date = ? ${start ? 'AND start_time < ? AND ? < end_time' : ''}`)
        .run(invigilator_id, date, ...(start ? [end, start] : []));
    }
  });
  res.json({ ok: true, sheet: !!sheet.written });
}));
api.post('/duty/period', wrap(async (req, res) => {
  const { date, start = '', end = '', on, college_id } = req.body || {};
  if (!DATE_RE.test(date || '')) throw new HttpError(400, 'Invalid date');
  const people = db.prepare(`SELECT id, name, sheet_row FROM invigilators WHERE active = 1 ${college_id ? 'AND college_id = ?' : ''}`).all(...(college_id ? [college_id] : []));
  const ids = people.map((r) => r.id);
  await writeMarksToSheet(people.map((inv) => ({ inv, date, start, end, on })));
  tx(() => ids.forEach((id) => (on
    ? db.prepare('INSERT OR IGNORE INTO duty_days (invigilator_id, date, start_time, end_time) VALUES (?, ?, ?, ?)').run(id, date, start, end)
    : db.prepare(`DELETE FROM duty_days WHERE invigilator_id = ? AND date = ? ${start ? "AND (start_time = '' OR (start_time < ? AND ? < end_time))" : ''}`)
      .run(id, date, ...(start ? [end, start] : [])))));
  res.json({ changed: ids.length });
}));
api.post('/duty/clear', (req, res) => {
  if (getSetting('sheet_inv_url')) throw new HttpError(400, 'The marks come from the Google Sheet – clear them there (the next sync would bring them back).');
  const r = db.prepare('DELETE FROM duty_days').run();
  db.exec('UPDATE invigilators SET duty_limited = 0');
  log('duty_cleared', { detail: `All duty-day marks cleared (${r.changes})`, actor: req.user.username });
  res.json({ deleted: r.changes });
});

// ───────────────────────────── registrations waiting for approval ─────────────────────────────
api.get('/registrations', (req, res) => {
  res.json(db.prepare(`SELECT r.id, r.username, r.phone, r.created_at, i.id AS invigilator_id, i.name, c.abbr, c.color
    FROM registrations r JOIN invigilators i ON i.id = r.invigilator_id JOIN colleges c ON c.id = i.college_id ORDER BY r.id`).all());
});
api.post('/registrations/:id/approve', (req, res) => {
  const r = db.prepare('SELECT * FROM registrations WHERE id = ?').get(req.params.id);
  if (!r) throw new HttpError(404, 'Registration not found');
  tx(() => {
    const taken = db.prepare('SELECT invigilator_id FROM users WHERE username = ?').get(r.username);
    if (taken && taken.invigilator_id !== r.invigilator_id) throw new HttpError(409, `Username ${r.username} is now used by another account – reject and ask them to register again.`);
    db.prepare('UPDATE users SET username = ?, password_hash = ?, initial_password = NULL WHERE invigilator_id = ?').run(r.username, r.password_hash, r.invigilator_id);
    db.prepare('DELETE FROM registrations WHERE id = ?').run(r.id);
    log('registration_approved', { invigilatorId: r.invigilator_id, detail: `Registration approved (username ${r.username})`, actor: req.user.username });
  });
  res.json({ ok: true });
});
api.delete('/registrations/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM registrations WHERE id = ?').get(req.params.id);
  if (!r) throw new HttpError(404, 'Registration not found');
  db.prepare('DELETE FROM registrations WHERE id = ?').run(r.id);
  log('registration_rejected', { invigilatorId: r.invigilator_id, detail: `Registration rejected (username ${r.username})`, actor: req.user.username });
  res.json({ ok: true });
});

// ───────────────────────────── Excel export & templates ─────────────────────────────
const sendXlsx = (res, filename, buf) => {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
};
api.get('/templates/:kind', wrap(async (req, res) => {
  const t = {
    halls: { columns: [{ header: 'Hall', key: 'h', width: 16 }, { header: 'Capacity', key: 'c' }, { header: 'College', key: 'col' }],
      rows: [{ h: 'A301', c: 40, col: 'CS' }, { h: 'B105 رسم', c: 30, col: 'ART' }, { h: 'HALL 1', c: 120, col: '' }] },
    invigilators: { columns: [{ header: 'Name', key: 'n', width: 30 }, { header: 'College', key: 'c' }, { header: '20/12', key: 'd1', width: 9 }, { header: '21/12', key: 'd2', width: 9 }, { header: '22/12', key: 'd3', width: 9 }],
      rows: [{ n: 'Ahmed Ali', c: 'ENG', d1: 1, d3: 1 }, { n: 'Sara Hassan', c: 'MED', d2: 1 }, { n: 'Omar Khaled', c: '', d1: 1, d2: 1 }] },
    exams: { columns: [{ header: 'Date', key: 'd' }, { header: 'Time', key: 't', width: 14 }, { header: 'Hall', key: 'h', width: 14 }, { header: 'College', key: 'c' }, { header: 'Subject', key: 'sub', width: 28 }],
      rows: [{ d: '20/12/2026', t: '10:00-12:00', h: 'A301', c: 'CS', sub: '' }, { d: '20/12/2026', t: '1:00-3:00', h: 'HALL 1', c: 'ART', sub: '' }] },
  }[req.params.kind];
  if (!t) throw new HttpError(404, 'Unknown template');
  const buf = await buildWorkbook([{ name: req.params.kind, ...t }]);
  if (req.params.kind !== 'invigilators') return sendXlsx(res, `${req.params.kind}-template.xlsx`, buf);
  // Show the colour option: the third person has no college, only a coloured name cell.
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  const fill = (row, argb) => { ws.getRow(row).getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } }; };
  fill(2, 'FF93C5FD'); fill(3, 'FFFCA5A5'); fill(4, 'FF86EFAC');
  const help = wb.addWorksheet('How to fill');
  help.getColumn(1).width = 100;
  ['One row per invigilator. Only the Name column is required.',
    'College: write the abbreviation in the College column, OR leave it empty and colour the name cell (one colour per college).',
    'Days: add one column per exam day (header = the date, e.g. 20/12 or 20/12/2026) and put 1 under each day the person works.',
    'People without any 1 can be assigned on any day.'].forEach((t, i) => { help.getCell(`A${i + 1}`).value = t; });
  sendXlsx(res, 'invigilators-template.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
}));
api.get('/export/schedule', wrap(async (req, res) => {
  const exams = attachAssignments(db.prepare(EXAM_SELECT + ' ORDER BY e.date, e.start_time, h.number').all());
  const st = { present: 'Present', absent: 'Absent', not_checked: 'Not checked in' };
  // one row per hall – or per committee in a lecture theatre / big drawing hall
  const who = (x) => x ? `${x.name} (${x.abbr}${x.rank === 'assistant' ? ' م' : ''})` : '';
  const rows = exams.flatMap((e) => {
    const groups = new Map();
    for (const x of [...e.assignments].sort((p, q) => (p.committee ?? 0) - (q.committee ?? 0) || p.slot - q.slot)) {
      const k = x.committee ?? 0;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(x);
    }
    if (!groups.size) groups.set(0, []);
    return [...groups].map(([k, list]) => {
      const r = { date: e.date, time: `${e.start_time}-${e.end_time}`, hall: e.hall_number, committee: k || '',
        capacity: e.students || e.capacity, college: e.college_abbr, subject: e.subject };
      list.slice(0, 3).forEach((x, i) => { r[`inv${i + 1}`] = who(x); r[`st${i + 1}`] = st[x.status]; });
      if (list.length > 3) r.inv3 = list.slice(2).map(who).join(' + ');
      return r;
    });
  });

  const invs = db.prepare(`SELECT i.name, c.abbr, u.username, u.initial_password,
      (SELECT COUNT(*) FROM assignments a WHERE a.invigilator_id = i.id) AS committees,
      (SELECT COUNT(*) FROM assignments a WHERE a.invigilator_id = i.id AND a.status='present') AS present,
      (SELECT COUNT(*) FROM assignments a WHERE a.invigilator_id = i.id AND a.status='absent') AS absent
    FROM invigilators i JOIN colleges c ON c.id = i.college_id LEFT JOIN users u ON u.invigilator_id = i.id ORDER BY c.id, i.name`).all();
  const sheets = [
    { name: 'Schedule', columns: [
      { header: 'Date', key: 'date', width: 12 }, { header: 'Time', key: 'time', width: 13 },
      { header: 'Hall', key: 'hall', width: 14 }, { header: 'Committee', key: 'committee', width: 10 }, { header: 'Students', key: 'capacity', width: 9 },
      { header: 'College', key: 'college', width: 9 }, { header: 'Subject', key: 'subject', width: 24 },
      { header: 'Invigilator 1', key: 'inv1', width: 28 }, { header: 'Attendance 1', key: 'st1', width: 14 },
      { header: 'Invigilator 2', key: 'inv2', width: 28 }, { header: 'Attendance 2', key: 'st2', width: 14 },
      { header: 'Invigilator 3', key: 'inv3', width: 28 }, { header: 'Attendance 3', key: 'st3', width: 14 }], rows },
    { name: 'Workload', columns: [
      { header: 'Name', key: 'name', width: 28 }, { header: 'College', key: 'abbr', width: 9 }, { header: 'Committees', key: 'committees', width: 12 },
      { header: 'Present', key: 'present', width: 9 }, { header: 'Absent', key: 'absent', width: 9 }], rows: invs },
  ];
  if (req.query.credentials === '1') sheets.push({ name: 'Accounts', columns: [
    { header: 'Name', key: 'name', width: 28 }, { header: 'College', key: 'abbr', width: 9 }, { header: 'Username', key: 'username', width: 20 },
    { header: 'Initial password', key: 'initial_password', width: 18 }], rows: invs.map((i) => ({ ...i, initial_password: i.initial_password || '(changed by user)' })) });
  sendXlsx(res, `exam-schedule-${today()}.xlsx`, await buildWorkbook(sheets));
}));

// Error handler
api.use((err, req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'File is too large (max 10 MB).' });
  if (/header row|not supported|no data|zip|end of central/i.test(err?.message || '')) return res.status(400).json({ error: err.message.includes('central') || err.message.includes('zip') ? 'This file could not be read as an Excel workbook.' : err.message });
  console.error(err);
  res.status(500).json({ error: 'Server error: ' + (err?.message || 'unknown') });
});
