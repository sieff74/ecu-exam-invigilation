// Invigilator distribution engine.
// Rules: 2 invigilators per exam hall; at least one from the exam's (hall's designated) college;
// the second from any college; balanced workload; never two overlapping periods.
import { db, tx, log } from './db.js';

export const overlaps = (a, b) =>
  a.date === b.date && a.start_time < b.end_time && b.start_time < a.end_time;

function loadState() {
  // halls staffed in the exams sheet are kept exactly as the sheet says; they only count for busy times and workload
  const allExams = db.prepare('SELECT id, hall_id, college_id, date, start_time, end_time, sheet_staffed FROM exams ORDER BY date, start_time, id').all();
  const exams = allExams.filter((e) => !e.sheet_staffed);
  const invs = db.prepare('SELECT id, name, college_id FROM invigilators WHERE active = 1').all();
  const assigns = db.prepare('SELECT a.id, a.exam_id, a.invigilator_id, a.slot FROM assignments a').all();
  return { exams, allExams, invs, assigns, duty: dutyMap() };
}

/** invigilator id → list of duty marks {date, start, end}. Invigilators without any mark (and not from a duty sheet) may work any time. */
export function dutyMap() {
  const m = new Map();
  for (const r of db.prepare('SELECT invigilator_id, date, start_time, end_time FROM duty_days').all()) {
    if (!m.has(r.invigilator_id)) m.set(r.invigilator_id, []);
    m.get(r.invigilator_id).push({ date: r.date, start: r.start_time, end: r.end_time });
  }
  // people from a duty sheet without a single 1 (e.g. X everywhere) are not available at all
  for (const i of db.prepare('SELECT id FROM invigilators WHERE duty_limited = 1').all()) if (!m.has(i.id)) m.set(i.id, []);
  return m;
}
/** Is the invigilator marked for this exam's date (whole day) or for a period overlapping its time? */
export const onDuty = (duty, invId, exam) => !duty.has(invId) || duty.get(invId).some((d) =>
  d.date === exam.date && (!d.start || (d.start < exam.end_time && exam.start_time < (d.end || '24:00'))));

/** Returns true if invigilator is busy in a period overlapping `exam` (ignoring `ignoreAssignmentId`). */
export function hasConflict(invigilatorId, exam, ignoreAssignmentId = null) {
  const rows = db.prepare(`
    SELECT e.id, e.date, e.start_time, e.end_time, a.id AS aid FROM assignments a
    JOIN exams e ON e.id = a.exam_id
    WHERE a.invigilator_id = ? AND e.date = ?`).all(invigilatorId, exam.date);
  return rows.find((r) => r.aid !== ignoreAssignmentId && r.id !== exam.id && overlaps(r, exam)) || null;
}

/** Candidate list for manual assignment / replacement, best options first. */
export function candidatesFor(examId, replacingAssignmentId = null) {
  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId);
  if (!exam) return null;
  const current = db.prepare('SELECT id, invigilator_id, slot FROM assignments WHERE exam_id = ?').all(examId);
  const others = current.filter((a) => a.id !== replacingAssignmentId);
  const otherHasCollege = others.some((a) =>
    db.prepare('SELECT college_id FROM invigilators WHERE id = ?').get(a.invigilator_id)?.college_id === exam.college_id);
  const loads = Object.fromEntries(
    db.prepare('SELECT invigilator_id, COUNT(*) n FROM assignments GROUP BY invigilator_id').all().map((r) => [r.invigilator_id, r.n]));
  const invs = db.prepare(`SELECT i.id, i.name, i.rank, i.college_id, c.abbr, c.color FROM invigilators i
    JOIN colleges c ON c.id = i.college_id WHERE i.active = 1`).all();
  const duty = dutyMap();
  const list = invs
    .filter((i) => !others.some((a) => a.invigilator_id === i.id) && !current.some((a) => a.id === replacingAssignmentId && a.invigilator_id === i.id))
    .map((i) => {
      const conflict = hasConflict(i.id, exam, replacingAssignmentId);
      const sameCollege = i.college_id === exam.college_id;
      return {
        ...i,
        load: loads[i.id] || 0,
        sameCollege,
        conflict: !!conflict,
        offDuty: !onDuty(duty, i.id, exam),
        // Would choosing this person leave the exam without a member of its college?
        breaksCollegeRule: !sameCollege && !otherHasCollege,
      };
    });
  list.sort((a, b) =>
    (a.conflict - b.conflict) || (a.offDuty - b.offDuty) || (a.breaksCollegeRule - b.breaksCollegeRule) ||
    (b.sameCollege - a.sameCollege) || (a.load - b.load) || a.name.localeCompare(b.name));
  return { exam, candidates: list };
}

/**
 * mode 'all'  – clear every assignment and distribute from scratch.
 * mode 'fill' – keep existing assignments, only fill empty slots.
 */
export function generate(mode = 'fill', actor = 'admin') {
  return tx(() => {
    if (mode === 'all') {
      db.exec('DELETE FROM assignments WHERE exam_id IN (SELECT id FROM exams WHERE sheet_staffed = 0)'); // the sheet's own placements stay
      log('generate_reset', { detail: 'All assignments cleared before automatic distribution', actor });
    }
    const { exams, allExams, invs, assigns, duty } = loadState();
    const warnings = [];
    if (!invs.length) return { created: 0, warnings: ['No active invigilators – import the invigilators list first.'] };

    const invById = new Map(invs.map((i) => [i.id, i]));
    const load = new Map(invs.map((i) => [i.id, 0]));
    const busy = new Map(invs.map((i) => [i.id, []]));
    const examSlots = new Map(exams.map((e) => [e.id, []])); // [{invId, slot}]
    const examById = new Map(allExams.map((e) => [e.id, e]));

    for (const a of assigns) {
      if (!invById.has(a.invigilator_id)) continue;
      load.set(a.invigilator_id, load.get(a.invigilator_id) + 1);
      busy.get(a.invigilator_id).push(examById.get(a.exam_id));
      examSlots.get(a.exam_id)?.push({ invId: a.invigilator_id, slot: a.slot });
    }

    // Random tie-break keeps repeated generations from always favouring the same people.
    const rnd = new Map(invs.map((i) => [i.id, Math.random()]));
    const pick = (exam, pool) => {
      const taken = examSlots.get(exam.id).map((s) => s.invId);
      let best = null;
      for (const inv of pool) {
        if (taken.includes(inv.id)) continue;
        if (!onDuty(duty, inv.id, exam)) continue; // not marked for this day / period
        if (busy.get(inv.id).some((b) => b && overlaps(b, exam))) continue;
        if (!best || load.get(inv.id) < load.get(best.id) ||
          (load.get(inv.id) === load.get(best.id) && rnd.get(inv.id) < rnd.get(best.id))) best = inv;
      }
      return best;
    };
    const ins = db.prepare('INSERT INTO assignments (exam_id, invigilator_id, slot) VALUES (?, ?, ?)');
    let created = 0;
    const place = (exam, inv) => {
      const used = examSlots.get(exam.id).map((s) => s.slot);
      const slot = used.includes(1) ? 2 : 1;
      ins.run(exam.id, inv.id, slot);
      examSlots.get(exam.id).push({ invId: inv.id, slot });
      load.set(inv.id, load.get(inv.id) + 1);
      busy.get(inv.id).push(exam);
      created++;
    };

    const hallLabel = db.prepare('SELECT number FROM halls WHERE id = ?');
    const collegeAbbr = db.prepare('SELECT abbr FROM colleges WHERE id = ?');
    const label = (e) => {
      const h = hallLabel.get(e.hall_id);
      return `${e.date} ${e.start_time}-${e.end_time}, hall ${h?.number}`;
    };

    // Pass 1: make sure every exam has one invigilator from its college.
    for (const exam of exams) {
      const slots = examSlots.get(exam.id);
      if (slots.length >= 2) continue;
      if (slots.some((s) => invById.get(s.invId)?.college_id === exam.college_id)) continue;
      const pool = invs.filter((i) => i.college_id === exam.college_id);
      const inv = pick(exam, pool);
      if (inv) place(exam, inv);
      else warnings.push(`${label(exam)}: no free ${collegeAbbr.get(exam.college_id)?.abbr} invigilator marked for this day – filled with another college, please review.`);
    }
    // Pass 2: fill remaining slots from any college, lowest workload first.
    for (const exam of exams) {
      while (examSlots.get(exam.id).length < 2) {
        const inv = pick(exam, invs);
        if (!inv) {
          warnings.push(`${label(exam)}: not enough free invigilators marked for this day/period (slot left empty) – mark more people on the Duty Days page.`);
          break;
        }
        place(exam, inv);
      }
    }
    log('generate', { detail: `Automatic distribution (${mode === 'all' ? 'full regenerate' : 'fill empty slots'}): ${created} assignments created`, actor });
    const loads = [...load.values()];
    return {
      created,
      warningCount: warnings.length,
      warnings: warnings.slice(0, 200),
      minLoad: loads.length ? Math.min(...loads) : 0,
      maxLoad: loads.length ? Math.max(...loads) : 0,
    };
  });
}
