// Excel (.xlsx) / CSV reading and writing helpers built on ExcelJS.
import ExcelJS from 'exceljs';
import { skipDates } from './ecu-defaults.js';
import { Readable } from 'node:stream';

const norm = (s) => String(s ?? '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[\s_\-.:#()]+/g, ' ').trim();

export const HALL_COLUMNS = {
  building: ['building', 'bldg', 'block', 'building name', 'مبنى', 'المبنى'],
  floor: ['floor', 'level', 'floor number', 'floor no', 'الطابق', 'طابق', 'الدور'],
  number: ['hall', 'hall number', 'hall no', 'hall name', 'room', 'room number', 'room no', 'القاعة', 'رقم القاعة', 'قاعة'],
  capacity: ['capacity', 'student capacity', 'students', 'seats', 'no of students', 'number of students', 'السعة', 'عدد الطلاب', 'سعة'],
  college: ['college', 'college abbreviation', 'college abbr', 'abbr', 'abbreviation', 'designated college', 'الكلية', 'رمز الكلية'],
};
export const INV_COLUMNS = {
  name: ['name', 'invigilator', 'invigilator name', 'full name', 'ta', 'ta name', 'الاسم', 'الأسم', 'اسم', 'الاسم بالكامل', 'اسم المراقب', 'المراقب', 'اسم المعيد', 'المعيد', 'المعيدين', 'معيد'],
  college: ['college', 'college abbreviation', 'college abbr', 'abbr', 'abbreviation', 'الكلية', 'رمز الكلية'],
  username: ['username', 'user name', 'login', 'اسم المستخدم'],
};
export const EXAM_COLUMNS = {
  date: ['date', 'exam date', 'day', 'التاريخ', 'تاريخ الامتحان', 'اليوم'],
  start_time: ['start', 'start time', 'from', 'time from', 'بداية', 'من', 'وقت البداية', 'يبدأ'],
  end_time: ['end', 'end time', 'to', 'time to', 'نهاية', 'إلى', 'الى', 'وقت النهاية', 'ينتهي'],
  time: ['time', 'period', 'timing', 'exam time', 'الوقت', 'الفترة', 'الموعد', 'التوقيت', 'المواعيد', 'وقت الامتحان'],
  building: HALL_COLUMNS.building,
  floor: HALL_COLUMNS.floor,
  number: [...HALL_COLUMNS.number, 'location', 'place', 'venue', 'المكان', 'مكان الامتحان', 'اللجنة', 'لجنة'],
  capacity: HALL_COLUMNS.capacity,
  college: HALL_COLUMNS.college,
  subject: ['subject', 'course', 'exam', 'course name', 'المادة', 'المقرر', 'اسم المادة'],
};

function cellValue(cell) {
  let v = cell.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) v = v.result;                       // formula
    else if ('richText' in v) v = v.richText.map((t) => t.text).join('');
    else if ('text' in v) v = v.text;                      // hyperlink
  }
  return v;
}

async function loadSheet(buffer, filename, sheetName) {
  const wb = new ExcelJS.Workbook();
  const lower = (filename || '').toLowerCase();
  if (lower.endsWith('.csv')) await wb.csv.read(Readable.from(buffer));
  else if (lower.endsWith('.xls')) throw new Error('Old .xls files are not supported. Please "Save As" .xlsx in Excel and upload again.');
  else await wb.xlsx.load(buffer);
  if (str(sheetName)) {
    const want = str(sheetName).toLowerCase();
    const named = wb.worksheets.find((w) => w.name.trim().toLowerCase() === want);
    if (!named) throw new Error(`No tab named "${sheetName}". Tabs in this file: ${wb.worksheets.map((w) => w.name).join(', ')}`);
    if (!named.rowCount) throw new Error(`The tab "${sheetName}" is empty.`);
    return { wb, ws: named };
  }
  const visible = (w) => w.state !== 'hidden' && w.state !== 'veryHidden';
  const ws = wb.worksheets.find((w) => w.rowCount > 0 && visible(w)) || wb.worksheets.find((w) => w.rowCount > 0);
  if (!ws) throw new Error('The file has no data.');
  return { wb, ws };
}

function findHeader(ws, columns, required) {
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const m = {};
    ws.getRow(r).eachCell((cell, col) => {
      const h = norm(cellValue(cell));
      for (const [key, aliases] of Object.entries(columns)) {
        if (!(key in m) && aliases.some((a) => norm(a) === h)) m[key] = col;
      }
    });
    if (required.every((k) => k in m)) return { headerRow: r, map: m };
  }
  throw new Error(`Could not find the header row. Required columns: ${required.join(', ')}. ` +
    `Accepted names include: ${required.map((k) => columns[k].slice(0, 3).join(' / ')).join('; ')}.`);
}

/** Reads the first worksheet of an uploaded file into objects keyed by the canonical column names. */
export async function readSheet(buffer, filename, columns, required, sheetName) {
  const { ws } = await loadSheet(buffer, filename, sheetName);
  const { headerRow, map } = findHeader(ws, columns, required);
  const rows = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    if (row.hidden) continue; // rows hidden in the sheet (Hide row) are not used
    const obj = { _row: r };
    let empty = true;
    for (const [key, col] of Object.entries(map)) {
      const v = cellValue(row.getCell(col));
      obj[key] = v;
      if (v !== null && v !== undefined && String(v).trim() !== '') empty = false;
    }
    if (!empty) rows.push(obj);
  }
  return rows;
}

// ───────── colours ─────────
const THEME_ORDER = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
function themePalette(wb) {
  const xml = wb._themes?.theme1 || '';
  return THEME_ORDER.map((n) => {
    const m = xml.match(new RegExp(`<a:${n}>[\\s\\S]*?(?:srgbClr val="([0-9A-Fa-f]{6})"|lastClr="([0-9A-Fa-f]{6})")`));
    return m ? (m[1] || m[2]).toLowerCase() : null;
  });
}
function applyTint(hex, tint) {
  if (!tint) return hex;
  let [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0, l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const f = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  if (s === 0) r = g = b = l;
  else { const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; r = f(p, q, h + 1 / 3); g = f(p, q, h); b = f(p, q, h - 1 / 3); }
  return [r, g, b].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}
/** Returns { key, hex } for an ExcelJS colour object, or null for no/white colour. */
function colorOf(c, palette) {
  if (!c) return null;
  let hex = null;
  if (c.argb && /^[0-9A-Fa-f]{8}$/.test(c.argb)) hex = c.argb.slice(2).toLowerCase();
  else if (c.theme !== undefined && palette[c.theme]) hex = applyTint(palette[c.theme], c.tint);
  else if (c.indexed !== undefined) return c.indexed === 64 ? null : { key: `indexed:${c.indexed}`, hex: null };
  if (!hex || hex === 'ffffff') return null;
  return { key: '#' + hex, hex: '#' + hex };
}
function cellColor(cell, palette) {
  const fill = cell.fill;
  if (fill?.type === 'pattern' && fill.pattern && fill.pattern !== 'none') {
    const c = colorOf(fill.fgColor || fill.bgColor, palette);
    if (c) return c;
  }
  if (fill?.type === 'gradient' && fill.stops?.length) {
    const c = colorOf(fill.stops[0].color, palette);
    if (c) return c;
  }
  const fc = colorOf(cell.font?.color, palette);
  if (fc && fc.hex !== '#000000') return fc;
  return null;
}

const HALL_RE = /^([ABC]\s*-?\s*\d+|hall\s*\d+|قاعة|مدرج|معمل|lab\s*\d+)/i;
const CODE_RE = /^[A-Za-z؀-ۿ&.\s]{1,12}$/;

/** For tabs without a header row: find the hall, time, date and college columns from the values. */
function guessColumns(ws) {
  const sample = [];
  for (let r = 1; r <= ws.rowCount && sample.length < 40; r++) {
    const row = ws.getRow(r);
    if (row.cellCount && row.values.some((v) => str(v) !== '')) sample.push(row);
  }
  if (!sample.length) return null;
  const cols = Math.max(...sample.map((r) => r.cellCount));
  const score = { number: [], time: [], date: [], college: [] };
  for (let c = 1; c <= cols; c++) {
    const vals = sample.map((r) => cellValue(r.getCell(c))).filter((v) => str(v) !== '');
    const share = (fn) => (vals.length ? vals.filter(fn).length / sample.length : 0);
    score.number[c] = share((v) => HALL_RE.test(str(v)));
    score.time[c] = share((v) => !!parseTimeRange(v));
    score.date[c] = share((v) => !parseTimeRange(v) && !!parseDate(v, { loose: true }));
    score.college[c] = share((v) => CODE_RE.test(str(v)) && !HALL_RE.test(str(v)));
  }
  const pick = (key, taken) => {
    let best = 0, col = null;
    for (let c = 1; c <= cols; c++) if (!taken.includes(c) && score[key][c] > best) { best = score[key][c]; col = c; }
    return best >= 0.5 ? col : null;
  };
  const map = {};
  map.number = pick('number', []);
  if (!map.number) return null;
  map.time = pick('time', [map.number]);
  if (!map.time) return null;
  const d = pick('date', [map.number, map.time]);
  if (d) map.date = d;
  const col = pick('college', Object.values(map));
  if (col) map.college = col;
  return map;
}

const normArabic = (v) => v.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();

/**
 * "نوران رواش (MEDIA)حمدان منصور (MEDIA)" → two people. Each person is "name (CODE)"; text without a code
 * (e.g. "لجنه خاصه") is returned as a note.
 */
export function splitPeople(cell) {
  // "خالد السيد (H) م ندى محسن (CS)" → [{خالد السيد, H, rank: assistant}, {ندى محسن, CS}]
  // The "م" right after a college code = مدرس مساعد (assistant lecturer) for the person before it.
  const out = [];
  const clean = (v) => v.replace(/^[\s,،/+&\-–|]+|[\s,،/+&\-–|]+$/g, '').replace(/\s+/g, ' ').trim();
  const re = /([^()]+?)\s*\(\s*([A-Za-z][A-Za-z&]{0,9})\s*\)/g;
  let m, last = 0;
  while ((m = re.exec(cell))) {
    let name = clean(m[1]).replace(/^[\d٠-٩]+[\s.\-–)]*/, '').trim(); // a number typed before the name: "1فاطمه سامى" 
    const prev = out[out.length - 1];
    if (prev?.code) {
      const tail = name.match(/^م\.?(?:\s+|$)(.*)$/); // "(CS) م …" with a space
      if (tail) { prev.rank = 'assistant'; name = tail[1].trim(); }
      else if (/^م\S{2}/.test(name)) prev.maybeGlued = true; // "(CS)مهنا …": decided against the invigilators sheet
    }
    if (name) out.push({ name, code: m[2].toUpperCase() });
    last = re.lastIndex;
  }
  const rest = clean(cell.slice(last));
  if (rest && /\p{L}/u.test(rest)) {
    if (/^م\.?$/.test(rest) && out.length && out[out.length - 1].code) out[out.length - 1].rank = 'assistant';
    else out.push({ name: rest });
  }
  return out;
}

/**
 * Reads exam places & times from every tab (or only `sheetName`). A tab may have a header row
 * (Date / Time / Hall …) or none; when there is no date column the date is taken from the tab name.
 */
export async function readExamWorkbook(buffer, filename, sheetName) {
  const { wb, ws: only } = await loadSheet(buffer, filename, sheetName);
  const palette = themePalette(wb);
  // Every tab is read, hidden ones too: the exams office hides the tabs of days that are over, and those
  // committees must stay in each invigilator's schedule and count (hidden ROWS are still left out, below).
  const sheets = str(sheetName) ? [only] : wb.worksheets.filter((w) => w.rowCount > 0);
  const rows = [], tabs = [], problems = [];
  let ref = new Date();
  for (const ws of sheets) {
    let map, start;
    try {
      const h = findHeader(ws, EXAM_COLUMNS, ['number']);
      if (!h.map.time && !(h.map.start_time && h.map.end_time) && !h.map.start_time) throw new Error('no time column');
      map = h.map; start = h.headerRow + 1;
    } catch {
      map = guessColumns(ws); start = 1;
    }
    if (!map) { if (sheets.length === 1) throw new Error('Could not find the hall and time columns in this sheet.'); problems.push(`Tab "${ws.name}" skipped: no hall / time columns found`); continue; }
    // Columns with the invigilators the exams office already placed ("مراقب 1", "لجنه 2" …),
    // the number of students ("عدد الطلاب") and the number of invigilators needed ("عدد المراقبين").
    const invCols = [];
    let studentsCol = null, neededCol = null;
    for (let r = 1; r <= Math.min(5, ws.rowCount); r++) {
      ws.getRow(r).eachCell((cell, col) => {
        const h = normArabic(str(cellValue(cell)));
        if (/^(مراقب|ملاحظ|لجنه|invigilator|proctor)\s*\d+$/i.test(h) && !invCols.includes(col)) invCols.push(col);
        else if (/عدد الطلاب|students/i.test(h)) studentsCol = col;
        else if (/عدد المراقبين|invigilators needed/i.test(h)) neededCol = col;
      });
    }
    invCols.sort((a, b) => a - b);
    const tabDate = parseTabDate(ws.name, ref);
    if (!map.date && !tabDate) { problems.push(`Tab "${ws.name}" skipped: the date could not be read from the tab name (name it like "السبت 26/12")`); continue; }
    if (tabDate) ref = new Date(tabDate + 'T00:00:00');
    if (tabDate && skipDates().has(tabDate)) continue; // a day that is not counted (SKIP_DATES)
    let n = 0;
    for (let r = start; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      if (row.hidden) continue; // hidden rows (Hide row in Google Sheets) are not part of the schedule
      const obj = { _row: sheets.length > 1 ? `${r} (tab "${ws.name}")` : r };
      let empty = true;
      for (const [key, col] of Object.entries(map)) {
        const v = cellValue(row.getCell(col));
        obj[key] = v;
        if (str(v) !== '') empty = false;
      }
      if (empty || !str(obj.number)) continue;
      if (!map.date || !str(obj.date)) obj.date = tabDate;
      obj._color = cellColor(row.getCell(map.number), palette)?.hex || null;
      if (invCols.length) {
        obj.people = [];
        obj.notes = [];
        // In a lecture theatre / big drawing hall every cell under "لجنه 1، لجنه 2 …" is one committee (usually 2 people):
        // remember which cell each person came from.
        invCols.forEach((col, idx) => {
          for (const p of splitPeople(str(cellValue(row.getCell(col))))) (p.code ? obj.people : obj.notes).push(p.code ? { ...p, cell: idx + 1 } : p.name);
        });
        obj.hasPeopleColumns = true;
      }
      if (studentsCol) obj.students = parseInt(toLatinDigits(str(cellValue(row.getCell(studentsCol)))), 10) || null;
      if (neededCol) obj.needed = parseInt(toLatinDigits(str(cellValue(row.getCell(neededCol)))), 10) || null;
      rows.push(obj);
      n++;
    }
    tabs.push({ name: ws.name, date: tabDate, rows: n });
  }
  return { rows, tabs, problems };
}

// A 1 (or ✓) means "on duty"; X / ☓ / 0 / empty mean not.
const MARK_YES = /^(1|1\.0|✓|✔|✅|yes|y|true|نعم|ن|√|\*)$/i;
const CODE_IN_NAME = /\(\s*([A-Za-z][A-Za-z&]{0,9})\s*\)/;

/**
 * Reads the invigilators list. Supports:
 *  - a plain list (Name + College),
 *  - one column per day (header = date) with 1 under the days the person works,
 *  - one column per period: a header row of dates (merged over the day's periods) and a row of times
 *    ("10:00-12:00", "1:00-3:00") with 1 under each period the person works – like the exams office sheet.
 * The college comes from a College column, from a code in the name ("Reham Mohamed (CS)") or from the name cell colour.
 * A legend anywhere in the sheet ("كلية حاسبات | اخضر | CS") gives the colleges' full names.
 */
export async function readInvigilatorSheet(buffer, filename, sheetName) {
  const { wb, ws } = await loadSheet(buffer, filename, sheetName);
  const palette = themePalette(wb);
  const { headerRow, map } = findHeader(ws, INV_COLUMNS, ['name']);
  const used = new Set(Object.values(map));
  const lastCol = Math.max(ws.columnCount, ws.getRow(headerRow).cellCount);
  const near = [];
  for (let r = Math.max(1, headerRow - 2); r <= Math.min(ws.rowCount, headerRow + 5); r++) near.push(r);

  // Date row(s) and time row: the rows near the header with the most dates / time ranges.
  const countIn = (r, fn) => { let n = 0; for (let c = 1; c <= lastCol; c++) if (!used.has(c) && fn(cellValue(ws.getRow(r).getCell(c)))) n++; return n; };
  const isTime = (v) => !!parseTimeRange(v);
  const isDate = (v) => !isTime(v) && !!parseDate(v, { loose: true });
  const dateRow = near.reduce((best, r) => (countIn(r, isDate) > (best ? countIn(best, isDate) : 0) ? r : best), null);
  const timeRow = near.reduce((best, r) => (countIn(r, isTime) >= 2 && countIn(r, isTime) > (best ? countIn(best, isTime) : 0) ? r : best), null);

  const markCols = [];
  let carry = null;
  for (let col = 1; col <= lastCol; col++) {
    if (used.has(col)) { carry = null; continue; }
    let d = dateRow ? parseDate(cellValue(ws.getRow(dateRow).getCell(col)), { loose: true }) : null;
    const t = timeRow ? parseTimeRange(cellValue(ws.getRow(timeRow).getCell(col))) : null;
    if (!d && t && carry) d = carry; // merged date cell spanning several period columns
    if (d) carry = d;
    if (!d) { if (!t) carry = null; continue; }
    markCols.push({ col, date: d, start: t?.[0] || '', end: t?.[1] || '' });
  }
  const firstDataRow = Math.max(headerRow, dateRow || 0, timeRow || 0) + 1;

  const rows = [];
  const hiddenPeople = [];
  const colors = new Map();
  const legend = {};
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    // legend rows: "كلية حاسبات | اخضر | CS"
    const texts = [];
    row.eachCell((cell) => texts.push(str(cellValue(cell))));
    const code = texts.find((t) => /^[A-Z][A-Z&]{0,9}$/.test(t));
    const college = texts.find((t) => /^كلي[ةه]\s+\S/.test(t));
    if (code && college && texts.length <= 6) legend[code] = college.replace(/^كليه/, 'كلية');
    if (r < firstDataRow) continue;

    const nameCell = row.getCell(map.name);
    let name = str(cellValue(nameCell)).replace(/\s+/g, ' ');
    if (!name || /^كلي[ةه]\s/.test(name)) continue;
    // A hidden row (Hide row) = not invigilating: control staff, on leave … – remember the name, use nothing else
    if (row.hidden) { hiddenPeople.push(name); continue; }
    let collegeText = map.college ? str(cellValue(row.getCell(map.college))) : '';
    const m = name.match(CODE_IN_NAME);
    let rank = null;
    if (m) {
      if (!collegeText) collegeText = m[1].toUpperCase();
      // "… (LAW) م" – the م after the college code means مدرس مساعد (assistant lecturer), not part of the name
      if (/^\s*م\.?\s*$/.test(name.slice(m.index + m[0].length))) rank = 'assistant';
      name = name.replace(CODE_IN_NAME, ' ').replace(/\s+/g, ' ').trim();
    }
    if (/\sم\.?$/.test(name)) { rank = 'assistant'; name = name.replace(/\sم\.?$/, '').trim(); }
    let color = cellColor(nameCell, palette);
    if (!color) {
      for (let col = 1; col <= lastCol && !color; col++) {
        if (col !== map.name && !markCols.some((d) => d.col === col)) color = cellColor(row.getCell(col), palette);
      }
    }
    const slots = markCols.filter((d) => MARK_YES.test(toLatinDigits(str(cellValue(row.getCell(d.col))))))
      .map(({ date, start, end }) => ({ date, start, end }));
    const item = { _row: r, name, rank, college: collegeText, username: map.username ? str(cellValue(row.getCell(map.username))).toLowerCase() : '',
      color: color?.key || null, slots, days: [...new Set(slots.map((x) => x.date))] };
    rows.push(item);
    if (color && !item.college) {
      const c = colors.get(color.key) || { key: color.key, hex: color.hex, count: 0, samples: [] };
      c.count++;
      if (c.samples.length < 3) c.samples.push(name);
      colors.set(color.key, c);
    }
  }
  return {
    rows,
    // people in hidden rows: "خالد السيد (H) م" → { name: 'خالد السيد', college: 'H' }
    hidden: hiddenPeople.map((n) => {
      const m = n.match(CODE_IN_NAME);
      return { name: (m ? n.replace(CODE_IN_NAME, ' ') : n).replace(/\s+م\.?$/, '').replace(/\s+/g, ' ').trim(), college: m ? m[1].toUpperCase() : '' };
    }),
    dates: [...new Set(markCols.map((d) => d.date))].sort(),
    periods: markCols.length,
    byPeriod: markCols.some((d) => d.start),
    colors: [...colors.values()],
    legend,
    hasCollegeColumn: !!map.college,
    // where things are in the sheet, so the website can write marks back into the right cells
    layout: { tab: ws.name, nameCol: map.name, cols: markCols.map(({ col, date, start, end }) => ({ col, date, start, end })) },
  };
}

export const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

export function parseBuilding(v) {
  const m = str(v).toUpperCase().match(/\b([ABC])\b|^([ABC])|([ABC])$/);
  if (m) return m[1] || m[2] || m[3];
  const ar = { 'أ': 'A', 'ا': 'A', 'ب': 'B', 'ج': 'C' }[str(v).replace(/^(مبنى|المبنى)\s*/, '')];
  return ar || null;
}
export function toLatinDigits(v) {
  return String(v ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
}
export function parseFloor(v) {
  const m = toLatinDigits(str(v)).match(/\d+/);
  const n = m ? parseInt(m[0], 10) : NaN;
  return n >= 1 && n <= 5 ? n : null;
}
/** "A101" / "B-205" → { building, floor } */
export function parseHallCode(v) {
  const m = toLatinDigits(str(v)).toUpperCase().match(/^([ABC])\s*-?\s*(\d)/);
  return m ? { building: m[1], floor: parseInt(m[2], 10) } : null;
}
const pad = (n) => String(n).padStart(2, '0');
const MONTHS = [['jan', 'يناير'], ['feb', 'فبراير'], ['mar', 'مارس'], ['apr', 'أبريل', 'ابريل'], ['may', 'مايو'], ['jun', 'يونيو', 'يونيه'],
  ['jul', 'يوليو', 'يوليه'], ['aug', 'أغسطس', 'اغسطس'], ['sep', 'سبتمبر'], ['oct', 'أكتوبر', 'اكتوبر'], ['nov', 'نوفمبر'], ['dec', 'ديسمبر']];
const WEEKDAYS = [['sunday', 'sun', 'الأحد', 'الاحد'], ['monday', 'mon', 'الاثنين', 'الإثنين', 'الاتنين'], ['tuesday', 'tue', 'الثلاثاء', 'الثلاثا', 'التلات'],
  ['wednesday', 'wed', 'الأربعاء', 'الاربعاء', 'الاربع'], ['thursday', 'thu', 'الخميس'], ['friday', 'fri', 'الجمعة', 'الجمعه'], ['saturday', 'sat', 'السبت']];

/**
 * Reads a date from a tab name such as "الاربعاء 23/12 فتره اولي", "الاثنين 2812", "السبت 21" (= 2/1).
 * The weekday in the name and the closeness to the previous tab (ref) decide between readings and the year.
 */
export function parseTabDate(name, ref = new Date()) {
  const s = toLatinDigits(name).toLowerCase();
  const wd = WEEKDAYS.findIndex((ns) => ns.some((n) => s.includes(n)));
  const cands = [];
  let m = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/) || null;
  if (m) cands.push([+m[1], +m[2], +m[3]]);
  else if ((m = s.match(/(\d{1,2})[-/._](\d{1,2})[-/._](\d{2,4})/))) cands.push([m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]]);
  else {
    const dm = [];
    if ((m = s.match(/(\d{1,2})\s*[-/.\\_]\s*(\d{1,2})/)) || (m = s.match(/(?:^|\D)(\d{1,2})\s+(\d{1,2})(?:\D|$)/))) dm.push([+m[1], +m[2]]);
    else if ((m = s.match(/(?:^|\D)(\d{2,4})(?:\D|$)/))) {
      const t = m[1];
      if (t.length === 2) dm.push([+t[0], +t[1]]);
      if (t.length === 3) dm.push([+t.slice(0, 2), +t[2]], [+t[0], +t.slice(1)]);
      if (t.length === 4) dm.push([+t.slice(0, 2), +t.slice(2)]);
    }
    const mi = MONTHS.findIndex((names) => names.some((n) => s.includes(n)));
    if (mi >= 0 && (m = s.match(/(?:^|\D)(\d{1,2})(?:\D|$)/))) dm.splice(0, dm.length, [+m[1], mi + 1]);
    const y0 = ref.getFullYear();
    for (const [d, mo] of dm) for (const y of [y0 - 1, y0, y0 + 1]) cands.push([y, mo, d]);
  }
  let best = null;
  for (const [y, mo, d] of cands) {
    const iso = validDate(y, mo, d);
    if (!iso) continue;
    const dt = new Date(y, mo - 1, d);
    if (wd >= 0 && dt.getDay() !== wd) continue;
    const dist = Math.abs(dt - ref);
    if (!best || dist < best.dist) best = { iso, dist };
  }
  return best?.iso || null;
}

const normAmPm = (s) => s.replace(/صباح[اًا]*/g, 'ص').replace(/مساء[ًا]*/g, 'م').replace(/ظهر[اًا]*|الظهر/g, 'م');
function inferYear(month, day) {
  const now = new Date();
  let y = now.getFullYear();
  const d = new Date(y, month - 1, day);
  if (d < new Date(now.getFullYear(), now.getMonth(), now.getDate() - 120)) y++;
  return y;
}
function validDate(y, m, d) {
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === +y && dt.getMonth() === m - 1 && dt.getDate() === +d ? `${y}-${pad(m)}-${pad(d)}` : null;
}
/** Accepts Date cells, 2026-12-15, 15/12/2026, 15-12, "السبت 15/12", Excel serial numbers. */
export function parseDate(v, { loose = false } = {}) {
  if (v instanceof Date) return isNaN(v) ? null : v.toISOString().slice(0, 10);
  const s = toLatinDigits(str(v));
  if (!s) return null;
  let m = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return validDate(+m[1], +m[2], +m[3]);
  m = s.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/); // day/month/year
  if (m) return validDate(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = s.match(/(^|\D)(\d{1,2})[-/.](\d{1,2})(\D|$)/);  // day/month without year
  if (m) return validDate(inferYear(+m[3], +m[2]), +m[3], +m[2]);
  const low = s.toLowerCase();
  const mi = MONTHS.findIndex((names) => names.some((n) => low.includes(n)));
  m = low.match(/(\d{1,2})(?!\d)/);
  if (mi >= 0 && m) {
    const y = low.match(/\d{4}/);
    return validDate(y ? +y[0] : inferYear(mi + 1, +m[1]), mi + 1, +m[1]);
  }
  if (!loose && /^\d{5}(\.\d+)?$/.test(s)) { // Excel serial date
    return new Date(Math.round((parseFloat(s) - 25569) * 86400000)).toISOString().slice(0, 10);
  }
  return null;
}
function fmtTime(h, min, suf, guessPm) {
  suf = (suf || '').toLowerCase();
  if ((suf === 'pm' || suf === 'م') && h < 12) h += 12;
  if ((suf === 'am' || suf === 'ص') && h === 12) h = 0;
  if (!suf && guessPm && h >= 1 && h <= 6) h += 12; // "1-3" means 13:00-15:00
  if (h > 23 || min > 59) return null;
  return `${pad(h)}:${pad(min)}`;
}
export function parseTime(v) {
  if (v instanceof Date) return `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
  if (typeof v === 'number' && v < 1) { // fraction of a day
    const mins = Math.round(v * 1440);
    return `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
  }
  const m = normAmPm(toLatinDigits(str(v))).match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|ص|م)?$/i);
  if (!m) return null;
  return fmtTime(parseInt(m[1], 10), parseInt(m[2] || '0', 10), m[3], true);
}
/** "9:00-11:00", "9 - 11", "من 9 ص إلى 11 ص", "12:30 pm - 2:30 pm" → [start, end] */
export function parseTimeRange(v) {
  const s = normAmPm(toLatinDigits(str(v)));
  const re = /(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|ص|م(?![؀-ۿ]))?/gi;
  const parts = [...s.matchAll(re)].slice(0, 2);
  if (parts.length < 2) return null;
  const sufB = parts[1][3];
  const start = fmtTime(+parts[0][1], +(parts[0][2] || 0), parts[0][3] || sufB, true);
  let end = fmtTime(+parts[1][1], +(parts[1][2] || 0), sufB, true);
  if (start && end && end <= start && !sufB && +parts[1][1] < 12) end = fmtTime(+parts[1][1] + 12, +(parts[1][2] || 0), '', false);
  return start && end && end > start ? [start, end] : null;
}

/** Builds an .xlsx buffer from a header list and rows. */
export async function buildWorkbook(sheets) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Exam Invigilation System';
  for (const { name, columns, rows } of sheets) {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width || 16 }));
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    rows.forEach((r) => ws.addRow(r));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
