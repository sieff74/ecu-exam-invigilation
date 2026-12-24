// SQLite persistence layer (uses Node's built-in node:sqlite – no native build needed)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const DATA_DIR = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
export const DB_PATH = path.join(DATA_DIR, 'exams.db');

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS colleges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  abbr TEXT NOT NULL UNIQUE COLLATE NOCASE,
  color TEXT NOT NULL
);
-- A hall is identified by its name as written in the exams sheet (A301, B105 رسم, HALL 1 …).
-- Building / floor are optional extras (filled in when the name shows them, e.g. A301).
CREATE TABLE IF NOT EXISTS halls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  building TEXT,
  floor INTEGER,
  number TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 0,
  college_id INTEGER REFERENCES colleges(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS invigilators (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  college_id INTEGER NOT NULL REFERENCES colleges(id),
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','user')),
  invigilator_id INTEGER UNIQUE REFERENCES invigilators(id) ON DELETE CASCADE,
  initial_password TEXT
);
CREATE TABLE IF NOT EXISTS exams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hall_id INTEGER NOT NULL REFERENCES halls(id) ON DELETE CASCADE,
  college_id INTEGER NOT NULL REFERENCES colleges(id),
  subject TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  UNIQUE (hall_id, date, start_time)
);
CREATE TABLE IF NOT EXISTS assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  invigilator_id INTEGER NOT NULL REFERENCES invigilators(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL CHECK (slot >= 1),
  status TEXT NOT NULL DEFAULT 'not_checked' CHECK (status IN ('not_checked','present','absent')),
  checked_at TEXT,
  source TEXT NOT NULL DEFAULT 'site', -- 'sheet' = placed by the exams office in the Google Sheet
  UNIQUE (exam_id, slot),
  UNIQUE (exam_id, invigilator_id)
);
CREATE TABLE IF NOT EXISTS attendance_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  exam_id INTEGER,
  invigilator_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  actor TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
-- A duty mark: the invigilator works on this date; with start/end only in that period ('' = the whole day).
CREATE TABLE IF NOT EXISTS duty_days (
  invigilator_id INTEGER NOT NULL REFERENCES invigilators(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL DEFAULT '',
  end_time TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (invigilator_id, date, start_time)
);
CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invigilator_id INTEGER NOT NULL UNIQUE REFERENCES invigilators(id) ON DELETE CASCADE,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  phone TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_exams_date ON exams(date, start_time);
CREATE INDEX IF NOT EXISTS idx_assign_inv ON assignments(invigilator_id);
`);

// Columns added after the first release
function addColumn(table, column, def) {
  if (db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  return true;
}
addColumn('users', 'last_login', 'TEXT');
// v4: halls are identified by name only; building / floor optional
if (/CHECK \(building IN/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'halls'").get()?.sql || '')) {
  db.exec(`PRAGMA foreign_keys = OFF;
    CREATE TABLE halls_v4 (id INTEGER PRIMARY KEY AUTOINCREMENT, building TEXT, floor INTEGER, number TEXT NOT NULL,
      capacity INTEGER NOT NULL DEFAULT 0, college_id INTEGER REFERENCES colleges(id) ON DELETE SET NULL);
    INSERT INTO halls_v4 (id, building, floor, number, capacity, college_id) SELECT id, building, floor, number, capacity, college_id FROM halls;
    DROP TABLE halls;
    ALTER TABLE halls_v4 RENAME TO halls;
    PRAGMA foreign_keys = ON;`);
}
// v3: duty marks per period (older databases only had whole days)
if (!db.prepare('PRAGMA table_info(duty_days)').all().some((c) => c.name === 'start_time')) {
  db.exec(`ALTER TABLE duty_days RENAME TO duty_days_v2;
    CREATE TABLE duty_days (invigilator_id INTEGER NOT NULL REFERENCES invigilators(id) ON DELETE CASCADE, date TEXT NOT NULL,
      start_time TEXT NOT NULL DEFAULT '', end_time TEXT NOT NULL DEFAULT '', PRIMARY KEY (invigilator_id, date, start_time));
    INSERT INTO duty_days (invigilator_id, date) SELECT invigilator_id, date FROM duty_days_v2;
    DROP TABLE duty_days_v2;`);
}
addColumn('invigilators', 'color', 'TEXT');
// 1 = came from a duty sheet: works only in marked periods (no marks = not available)
addColumn('invigilators', 'duty_limited', 'INTEGER NOT NULL DEFAULT 0');
addColumn('invigilators', 'sheet_row', 'INTEGER');
// v5: the exams sheet may already say who invigilates each hall (any number of people per hall)
addColumn('invigilators', 'origin', 'TEXT');
// v6: "م" after the college code = مدرس مساعد (assistant lecturer): a rank, not part of the name
addColumn('invigilators', 'rank', 'TEXT');
// 1 = in the latest invigilators list (Google Sheet or uploaded file)
if (addColumn('invigilators', 'listed', 'INTEGER NOT NULL DEFAULT 0')) db.exec('UPDATE invigilators SET listed = 1 WHERE sheet_row IS NOT NULL');
for (const i of db.prepare("SELECT id, name, college_id FROM invigilators WHERE name LIKE '% م'").all()) {
  const clean = i.name.replace(/\s+م$/, '').trim();
  const twin = db.prepare('SELECT id FROM invigilators WHERE name = ? AND college_id = ? AND id != ?').get(clean, i.college_id, i.id);
  if (!twin) db.prepare("UPDATE invigilators SET name = ?, rank = 'assistant' WHERE id = ?").run(clean, i.id);
} // 'schedule' = only known from a name in the exams schedule
// Big halls: lecture theatres (مدرج) and big drawing halls hold several committees (لجنة 1، لجنة 2 …)
addColumn('halls', 'kind', "TEXT NOT NULL DEFAULT 'room'"); // room | lecture | drawing
addColumn('assignments', 'committee', 'INTEGER');          // committee number inside a big hall
for (const n of ['B1', 'C1', 'B3', 'A3', 'C3', 'A5', 'B5', 'C5']) db.prepare("UPDATE halls SET kind = 'lecture' WHERE UPPER(REPLACE(number, ' ', '')) = ? AND kind = 'room'").run(n);
for (const n of ['HALL1', 'HALL2']) db.prepare("UPDATE halls SET kind = 'drawing' WHERE UPPER(REPLACE(number, ' ', '')) = ? AND kind = 'room'").run(n);
addColumn('exams', 'students', 'INTEGER');      // "عدد الطلاب"
addColumn('exams', 'needed', 'INTEGER');        // "عدد المراقبين"
addColumn('exams', 'note', 'TEXT');             // e.g. "لجنه خاصه"
addColumn('exams', 'sheet_staffed', 'INTEGER NOT NULL DEFAULT 0'); // invigilators come from the sheet
addColumn('exams', 'site_edited', 'INTEGER NOT NULL DEFAULT 0');   // changed on the website → sync leaves this hall alone
if (/CHECK \(slot IN \(1,2\)\)/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'assignments'").get()?.sql || '')) {
  db.exec(`PRAGMA foreign_keys = OFF;
    CREATE TABLE assignments_v5 (id INTEGER PRIMARY KEY AUTOINCREMENT, exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      invigilator_id INTEGER NOT NULL REFERENCES invigilators(id) ON DELETE CASCADE, slot INTEGER NOT NULL CHECK (slot >= 1),
      status TEXT NOT NULL DEFAULT 'not_checked' CHECK (status IN ('not_checked','present','absent')), checked_at TEXT,
      source TEXT NOT NULL DEFAULT 'site', UNIQUE (exam_id, slot), UNIQUE (exam_id, invigilator_id));
    INSERT INTO assignments_v5 (id, exam_id, invigilator_id, slot, status, checked_at) SELECT id, exam_id, invigilator_id, slot, status, checked_at FROM assignments;
    DROP TABLE assignments;
    ALTER TABLE assignments_v5 RENAME TO assignments;
    CREATE INDEX IF NOT EXISTS idx_assign_inv ON assignments(invigilator_id);
    PRAGMA foreign_keys = ON;`);
} // row of this person in the Google Sheet (for writing marks back)

// The university's 8 colleges, with the codes and colours used in the exams office sheets.
export const DEFAULT_COLLEGES = [
  { name: 'كلية حاسبات', abbr: 'CS', color: '#00ff00' },
  { name: 'كلية بيطري', abbr: 'V', color: '#f1c232' },
  { name: 'كلية فنون', abbr: 'ART', color: '#ffccff' },
  { name: 'كلية تمريض', abbr: 'NUR', color: '#ff0000' },
  { name: 'كلية دراسات أدبية', abbr: 'L', color: '#bdd7ee' },
  { name: 'كلية إنسانيات', abbr: 'H', color: '#b7b7b7' },
  { name: 'كلية إعلام', abbr: 'MEDIA', color: '#3c78d8' },
  { name: 'كلية قانون', abbr: 'LAW', color: '#ff00ff' },
];
// The exams office's Google Sheets – linked from the first start, so everything loads by itself.
export const DEFAULT_SHEETS = {
  sheet_exam_url: 'https://docs.google.com/spreadsheets/d/1hSU8Aadqs_0l1nku5StWbr1kkV3DwTCu2XSXTfiyYoY/edit?usp=sharing',
  sheet_inv_url: 'https://docs.google.com/spreadsheets/d/1znUOnEzudWalNQzD_fnHke18Xnup8bGDqVjGaux5Qhg/edit?usp=sharing',
  public_sheet_link: 'https://docs.google.com/spreadsheets/d/1hSU8Aadqs_0l1nku5StWbr1kkV3DwTCu2XSXTfiyYoY/edit?usp=sharing',
};
// Earlier sheets of the exams office: a site still linked to one of them moves to the current ones.
const OLD_SHEET_IDS = ['1V1_TfFzDy164F7yRyRPnyszOp-3gVrYg_ZS5BhtPOU8', '1p0gSgY7sMyIge0vpYFc10wHP7CjE7_TtVgAlumH9DCw', '1hKp1S4M-K-U2wU8UaR6sv1brZlT8rGjtBFjxb-wi9Mc'];
// Names of the first version's placeholder colleges (replaced automatically when still untouched).
export const LEGACY_COLLEGE_NAMES = ['College of Engineering', 'College of Medicine', 'College of Science', 'College of Business',
  'College of Law', 'College of Arts', 'College of Education', 'College of Computer Science'];
const LEGACY_ABBRS = ['ENG', 'MED', 'SCI', 'BUS', 'LAW', 'ART', 'EDU', 'CS'];

function seed() {
  const c = db.prepare('SELECT COUNT(*) AS n FROM colleges').get().n;
  if (c === 0) {
    const ins = db.prepare('INSERT INTO colleges (name, abbr, color) VALUES (?, ?, ?)');
    for (const col of DEFAULT_COLLEGES) ins.run(col.name, col.abbr, col.color);
  }
  const a = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").get().n;
  if (a === 0) {
    const pw = process.env.ADMIN_PASSWORD || 'admin123';
    db.prepare("INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'admin')")
      .run(process.env.ADMIN_USERNAME || 'admin', bcrypt.hashSync(pw, 10));
    console.log(`Created default admin account (username: ${process.env.ADMIN_USERNAME || 'admin'})`);
  }
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('checkin_same_day_only', '1')").run();
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('self_registration', '1')").run();
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('color_map', '{}')").run();
  // first version's placeholder colleges, never edited and never mapped → switch to the university's colleges
  const cols = db.prepare('SELECT * FROM colleges ORDER BY id').all();
  const mapped = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'code_map'").get()?.value || '{}');
  if (cols.length === 8 && cols.every((c, i) => c.abbr === LEGACY_ABBRS[i] && c.name === LEGACY_COLLEGE_NAMES[i]) && !Object.keys(mapped).length) {
    db.exec("UPDATE colleges SET abbr = '~' || id");
    cols.forEach((c, i) => db.prepare('UPDATE colleges SET name = ?, abbr = ?, color = ? WHERE id = ?')
      .run(DEFAULT_COLLEGES[i].name, DEFAULT_COLLEGES[i].abbr, DEFAULT_COLLEGES[i].color, c.id));
  }
  // link the exams office sheets, read them every minute, assign new halls automatically, TAs can look up their schedule
  for (const [k, v] of Object.entries(DEFAULT_SHEETS)) {
    const cur = db.prepare('SELECT value FROM settings WHERE key = ?').get(k);
    const old = cur?.value && OLD_SHEET_IDS.some((id) => cur.value.includes(id));
    if (old && k === 'sheet_inv_url') {
      // the two-way script was installed in the old invigilators sheet: it has to be added to the new one
      db.prepare("UPDATE settings SET value = '' WHERE key IN ('sheet_script_url', 'inv_sheet_layout')").run();
    }
    if (!cur || !cur.value || old) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  }
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('sheet_auto_minutes', '1')").run();
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('sheet_auto_assign', '1')").run();
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('public_lookup', '1')").run();
}
seed();

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function getSetting(key) {
  return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
}

export function log(action, { examId = null, invigilatorId = null, detail = '', actor = '' } = {}) {
  db.prepare('INSERT INTO attendance_log (exam_id, invigilator_id, action, detail, actor) VALUES (?, ?, ?, ?, ?)')
    .run(examId, invigilatorId, action, detail, actor);
}
