// Schedule lookup straight from the two Google Sheets – no database.
// Used by the Vercel deployment (api/public/*): it reads the sheets, works out every person's committees
// exactly like the full site does (names split per cell, committees in lecture theatres, "م" = assistant
// lecturer, a "م" glued to the next name), and keeps the result in memory for a minute.
import crypto from 'node:crypto';
import { readExamWorkbook, readInvigilatorSheet, parseDate, parseTime, parseTimeRange, toLatinDigits, str } from './excel.js';
import { fetchSheet } from './sheets.js';
import { DEFAULT_COLLEGES, DEFAULT_SHEETS, skipDates } from './ecu-defaults.js';

export const normName = (s) => str(s).toLowerCase().replace(/[\u064B-\u065F\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه')
  .replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();

export const COLLEGES = DEFAULT_COLLEGES.map((c, i) => ({ id: i + 1, ...c }));
const byCode = new Map(COLLEGES.map((c) => [c.abbr, c]));

// Halls that hold several committees ("لجنه 1، لجنه 2 …"). Others are found by a cell holding two or more names.
const LECTURE = new Set(['B1', 'C1', 'B3', 'A3', 'C3', 'A5', 'B5', 'C5']);
const DRAWING = new Set(['HALL1', 'HALL2']);

export const links = () => ({
  exams: process.env.EXAMS_SHEET_URL || DEFAULT_SHEETS.sheet_exam_url,
  tas: process.env.TAS_SHEET_URL || DEFAULT_SHEETS.sheet_inv_url,
  public: process.env.PUBLIC_SHEET_URL || process.env.EXAMS_SHEET_URL || DEFAULT_SHEETS.public_sheet_link,
});

/** Today in Egypt, YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

/** Builds the whole lookup from the two sheet files (.xlsx buffers). */
export async function buildLookup(examBuffer, taBuffer) {
  const tas = await readInvigilatorSheet(taBuffer, 'invigilators.xlsx');
  const book = await readExamWorkbook(examBuffer, 'exams.xlsx');

  const people = new Map(); // `${normName}|${code}` → person
  const add = (name, code, rank, listed) => {
    const key = `${normName(name)}|${code}`;
    let p = people.get(key);
    if (!p) {
      p = { id: crypto.createHash('sha1').update(key).digest('hex').slice(0, 12), name: str(name), code, rank: rank || null, listed, items: [] };
      people.set(key, p);
    }
    return p;
  };
  // 1) everyone in the invigilators sheet
  for (const r of tas.rows) {
    const code = str(r.college).toUpperCase();
    if (byCode.has(code)) add(r.name, code, r.rank, true);
  }
  const listed = (key) => people.get(key)?.listed ? people.get(key) : null;
  // rows hidden in the invigilators sheet (control staff, on leave, not invigilating): never shown in the search
  const hiddenKeys = new Set((tas.hidden || []).map((h) => `${normName(h.name)}|${h.college}`));
  for (const k of hiddenKeys) people.delete(k);

  // 2) every hall row of the schedule
  const rows = [];
  for (const r of book.rows) {
    const date = typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : parseDate(r.date);
    let start = parseTime(r.start_time), end = parseTime(r.end_time);
    if (!start || !end) {
      const range = parseTimeRange(r.time) || parseTimeRange(r.start_time) || parseTimeRange(`${str(r.start_time)} - ${str(r.end_time)}`);
      if (range) [start, end] = range;
    }
    const hall = toLatinDigits(str(r.number)).replace(/\s+/g, ' ').trim();
    if (!date || !start || !end || !hall || skipDates().has(date)) continue; // SKIP_DATES: a day that is not counted
    const college = byCode.get(str(r.college).toUpperCase()) || null;
    const ppl = (r.people || []).filter((p) => byCode.has(str(p.code).toUpperCase())).map((p) => ({ ...p, code: str(p.code).toUpperCase() }));
    rows.push({ date, start, end, hall, college, subject: str(r.subject), people: ppl, note: (r.notes || []).join('، ') });
  }

  // names written in the schedule, and the ones written first in a cell (no "م" can be glued to them there)
  const writtenAlone = new Set(), firstInCell = new Set();
  for (const row of rows) {
    let lastCell = null;
    for (const p of row.people) {
      const k = `${normName(p.name)}|${p.code}`;
      writtenAlone.add(k);
      if (p.cell !== lastCell) firstInCell.add(k);
      lastCell = p.cell;
    }
  }
  const resolve = (p, prev) => {
    const n = normName(p.name), k = (v) => `${v}|${p.code}`;
    if (listed(k(n))) return listed(k(n));
    for (const v of [`${n} م`, n.replace(/ م$/, '')]) if (v !== n && listed(k(v))) return listed(k(v));
    // the previous person's "م" (assistant lecturer) glued to this name: "… (L)مهنا عبدالرحيم" = "… (L) م" + "هنا عبدالرحيم"
    if (prev && /^م\S{2}/.test(n) && prev.person.rank === 'assistant' && !prev.cellRank) {
      const v = n.slice(1);
      if (listed(k(v))) return listed(k(v));
      if (writtenAlone.has(k(v)) && !firstInCell.has(k(n))) return resolve({ ...p, name: p.name.trim().slice(1) }, null);
    }
    return add(p.name, p.code, p.rank, false); // only in the schedule
  };

  for (const row of rows) {
    const key = row.hall.toUpperCase().replace(/\s+/g, '');
    const crowded = row.people.some((p) => row.people.filter((q) => q.cell === p.cell).length >= 2);
    const kind = LECTURE.has(key) ? 'lecture' : DRAWING.has(key) ? 'drawing' : crowded ? (/^HALL\b/i.test(row.hall) ? 'drawing' : 'lecture') : 'room';
    const placed = [];
    let prev = null, prevCell = null;
    for (const p of row.people) {
      if (p.cell !== prevCell) { prev = null; prevCell = p.cell; }
      const person = resolve(p, prev);
      if (!placed.some((x) => x.person === person)) placed.push({ person, committee: kind === 'room' ? null : p.cell });
      prev = { person, cellRank: p.rank };
    }
    for (const me of placed) {
      me.person.items.push({
        status: null, committee: me.committee, date: row.date, start_time: row.start, end_time: row.end, subject: row.subject || null,
        hall_number: row.hall, hall_kind: kind,
        college_abbr: row.college?.abbr || null, college_color: row.college?.color || null, college_name: row.college?.name || null,
        co: placed.filter((x) => x !== me && (me.committee == null || x.committee === me.committee)).map((x) => card(x.person)),
      });
    }
  }
  for (const p of people.values()) p.items.sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time));
  // resigned / removed people are in neither sheet, so they are simply not here
  const list = [...people.values()].filter((p) => (p.listed || p.items.length) && !hiddenKeys.has(`${normName(p.name)}|${p.code}`)).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  return { list, byId: new Map(list.map((p) => [p.id, p])), builtAt: Date.now(), halls: rows.length, hidden: hiddenKeys.size };
}

const card = (p) => {
  const c = byCode.get(p.code);
  return { name: p.name, rank: p.rank, abbr: c.abbr, color: c.color };
};
const person = (p) => {
  const c = byCode.get(p.code);
  return { id: p.id, name: p.name, rank: p.rank, college_id: c.id, abbr: c.abbr, color: c.color, college_name: c.name };
};

// ── one lookup per warm server instance, refreshed from the sheets at most once a minute ──
const FRESH_MS = 60 * 1000;
let cache = null, loading = null;
export async function getLookup() {
  if (cache && Date.now() - cache.builtAt < FRESH_MS) return cache;
  if (!loading) {
    loading = (async () => {
      const l = links();
      const [exams, tas] = await Promise.all([fetchSheet(l.exams), fetchSheet(l.tas)]);
      return buildLookup(exams, tas);
    })().then((x) => { cache = x; return x; }).finally(() => { loading = null; });
  }
  try { return await loading; } catch (e) { if (cache) return cache; throw e; } // Google down: keep the last good copy
}

export async function search(q, collegeId) {
  const n = normName(q);
  if (n.length < 2) return [];
  const { list } = await getLookup();
  return list.filter((p) => normName(p.name).includes(n) && (!collegeId || byCode.get(p.code).id === Number(collegeId))).slice(0, 15).map(person);
}

export async function schedule(id) {
  const p = (await getLookup()).byId.get(String(id));
  if (!p) return null;
  return { invigilator: person(p), today: today(), sheetLink: links().public, assignments: p.items };
}

/**
 * Everyone's schedule in one small file, for the browser to search by itself (no request per letter typed).
 * People are listed once; each committee refers to its partners by their position in the list.
 */
export async function allData() {
  const { list, builtAt } = await getLookup();
  const index = new Map(list.map((p, i) => [p.id, i]));
  const people = list.map((p) => [p.id, p.name, p.code, p.rank === 'assistant' ? 1 : 0]);
  const keyOf = new Map(list.map((p) => [p, `${normName(p.name)}|${p.code}`]));
  const byKey = new Map(list.map((p) => [keyOf.get(p), p]));
  const items = list.map((p) => p.items.map((a) => [a.date, a.start_time, a.end_time, a.hall_number, a.hall_kind[0], a.committee ?? 0,
    a.college_abbr || '', a.subject || '', a.co.map((c) => index.get(byKey.get(`${normName(c.name)}|${c.abbr}`)?.id) ?? -1)]));
  return { v: 1, builtAt, today: today(), sheetLink: links().public, colleges: COLLEGES.map(({ id, abbr, name, color }) => ({ id, abbr, name, color })), people, items };
}
