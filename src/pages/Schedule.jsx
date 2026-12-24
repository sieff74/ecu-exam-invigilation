import { useEffect, useMemo, useState } from 'react';
import {
  Plus, Wand2, Pencil, Trash2, UserPlus, RefreshCw, X, AlertTriangle, Download, CalendarDays, Search, Clock, Eraser,
} from 'lucide-react';
import { api } from '../api.js';
import {
  useData, Loader, Modal, CollegeBadge, InvigilatorChip, StatusPill, Empty, useUi, useAction, fmtDate, hallLabel, fmtRange } from '../components/ui.jsx';
import AssignModal from '../components/AssignModal.jsx';
import { useT } from '../i18n.jsx';

export function groupByPeriod(exams) {
  const days = new Map();
  for (const e of exams) {
    if (!days.has(e.date)) days.set(e.date, new Map());
    const key = `${e.start_time}-${e.end_time}`;
    const d = days.get(e.date);
    if (!d.has(key)) d.set(key, []);
    d.get(key).push(e);
  }
  return [...days.entries()].map(([date, periods]) => ({
    date,
    periods: [...periods.entries()].map(([key, list]) => ({ key, start: list[0].start_time, end: list[0].end_time, exams: list })),
  }));
}

export default function Schedule() {
  const t = useT();
  const exams = useData('/exams');
  const colleges = useData('/colleges');
  const halls = useData('/halls');
  const { confirm } = useUi();
  const act = useAction();
  const [date, setDate] = useState('');
  const [college, setCollege] = useState('');
  const [q, setQ] = useState('');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [form, setForm] = useState(null);      // {mode:'add'|'edit', exam?, preset?}
  const [assign, setAssign] = useState(null);  // {exam, assignment}
  const [genOpen, setGenOpen] = useState(false);

  const reload = () => { exams.reload(); halls.reload(); };
  const all = exams.data || [];
  const dates = useMemo(() => [...new Set(all.map((e) => e.date))], [all]);
  // With a big schedule, open on today / the next exam day instead of rendering every hall at once.
  const [autoPicked, setAutoPicked] = useState(false);
  useEffect(() => {
    if (autoPicked || !exams.data) return;
    setAutoPicked(true);
    if (all.length > 150 && dates.length > 1) {
      const t = new Date().toLocaleDateString('en-CA');
      setDate(dates.find((d) => d >= t) || dates[dates.length - 1]);
    }
  }, [exams.data]);
  const filtered = all.filter((e) =>
    (!date || e.date === date) && (!college || String(e.college_id) === college) && (!onlyIssues || e.warnings.length) &&
    (!q || [e.hall_number, e.subject, ...e.assignments.map((a) => a.name)].some((s) => s?.toLowerCase().includes(q.toLowerCase()))));
  const groups = groupByPeriod(filtered);
  const issues = all.filter((e) => e.warnings.length).length;

  const removeExam = async (e) => {
    if (await confirm({ title: t("Delete exam session?"), message: t('Hall {hall} on {date} {time} and its invigilator assignments will be deleted.', { hall: e.hall_number, date: fmtDate(e.date), time: fmtRange(e.start_time, e.end_time) }), danger: true, okText: t("Delete") }))
      if (await act(() => api.del(`/exams/${e.id}`), t("Exam session deleted"))) reload();
  };
  const removePeriod = async (d, p) => {
    if (await confirm({ title: t("Delete whole period?"), message: t('All {n} exam halls on {date} {time} will be deleted with their assignments.', { n: p.exams.length, date: fmtDate(d), time: fmtRange(p.start, p.end) }), danger: true, okText: t("Delete period") }))
      if (await act(() => api.post('/exams/delete-period', { date: d, start_time: p.start, end_time: p.end }), t("Period deleted"))) reload();
  };
  const unassign = async (a) => {
    if (await confirm({ title: t("Remove invigilator?"), message: t('Remove {name} from this hall? The slot will become empty.', { name: a.name }), okText: t("Remove"), danger: true }))
      if (await act(() => api.del(`/assignments/${a.id}`), t('{name} removed', { name: a.name }))) reload();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Exam Schedule")}</h1>
          <p className="muted">{all.length} {t("exam sessions · halls organised by date and time period")}{issues > 0 && <> · <span className="t-amber">{issues} {t("need attention")}</span></>}</p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => api.download('/export/schedule', 'exam-schedule.xlsx')}><Download size={16} /> {t("Export")}</button>
          <button className="btn" onClick={() => setForm({ mode: 'add' })}><Plus size={16} /> {t("Add exams")}</button>
          <button className="btn btn-primary" onClick={() => setGenOpen(true)}><Wand2 size={16} /> {t("Auto-assign")}</button>
        </div>
      </div>

      <div className="toolbar">
        <select value={date} onChange={(e) => setDate(e.target.value)}>
          <option value="">{t("All dates")}</option>
          {dates.map((d) => <option key={d} value={d}>{fmtDate(d)}</option>)}
        </select>
        <select value={college} onChange={(e) => setCollege(e.target.value)}>
          <option value="">{t("All colleges")}</option>
          {colleges.data?.map((c) => <option key={c.id} value={c.id}>{c.abbr} – {c.name}</option>)}
        </select>
        <label className="search"><Search size={16} /><input placeholder={t("Hall, subject or invigilator…")} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> {t("Only halls needing attention")}</label>
      </div>

      <Loader state={exams}>
        {all.length === 0 ? (
          <Empty icon={CalendarDays} title={t("No exams scheduled yet")}>
            Add exam sessions with <b>{t("Add exams")}</b> or import an exam schedule Excel file.
          </Empty>
        ) : groups.length === 0 ? <Empty title={t("Nothing matches the filters")} /> : groups.map((g) => (
          <section key={g.date} className="day">
            <h2 className="day-title"><CalendarDays size={18} /> {fmtDate(g.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h2>
            {g.periods.map((p) => (
              <div key={p.key} className="period">
                <div className="period-head">
                  <span className="period-time"><Clock size={16} /> {fmtRange(p.start, p.end)}</span>
                  <span className="muted">{t('{n} halls', { n: p.exams.length })}</span>
                  <span className="spacer" />
                  <button className="btn btn-sm btn-ghost" onClick={() => setForm({ mode: 'add', preset: { date: g.date, start_time: p.start, end_time: p.end } })}><Plus size={14} /> {t("Add hall")}</button>
                  <button className="btn btn-sm btn-ghost t-red" onClick={() => removePeriod(g.date, p)}><Trash2 size={14} /> {t("Delete period")}</button>
                </div>
                <div className="exam-grid">
                  {p.exams.map((e) => (
                    <ExamCard key={e.id} exam={e}
                      onEdit={() => setForm({ mode: 'edit', exam: e })} onDelete={() => removeExam(e)}
                      onUseSheet={async () => { if (await act(() => api.post(`/exams/${e.id}/use-sheet`), t('Hall set back to the Google Sheet'))) reload(); }}
                      onAssign={(a) => setAssign({ exam: e, assignment: a })} onUnassign={unassign} />
                  ))}
                </div>
              </div>
            ))}
          </section>
        ))}
      </Loader>

      {form && <ExamForm {...form} halls={halls.data || []} colleges={colleges.data || []} exams={all}
        onClose={() => setForm(null)} onSaved={reload} />}
      {assign && <AssignModal {...assign} onClose={() => setAssign(null)} onDone={reload} />}
      {genOpen && <GenerateModal onClose={() => setGenOpen(false)} onDone={reload} />}
    </>
  );
}

export function ExamCard({ exam: e, onEdit, onDelete, onAssign, onUnassign, onUseSheet }) {
  const t = useT();
  // everyone placed in this hall (the exams sheet may put 1–4+), then empty places up to the number needed
  const need = Math.max(e.needed || 2, e.assignments.length);
  const sorted = [...e.assignments].sort((a, b) => (a.committee ?? 0) - (b.committee ?? 0) || a.slot - b.slot);
  const slots = [...sorted, ...Array(Math.max(0, need - e.assignments.length)).fill(null)];
  const big = e.hall_kind && e.hall_kind !== 'room';
  return (
    <div className={`exam-card ${e.warnings.length ? 'has-warn' : ''}`} style={{ borderTopColor: e.college_color }}>
      <div className="exam-top">
        <div>
          <div className="exam-hall">{hallLabel(e, null)}</div>
          <div className="muted small">
            {e.students ? t('{n} students', { n: e.students }) : e.capacity > 0 ? t('{n} seats', { n: e.capacity }) : ''}
            {e.needed ? ` · ${t('{n} invigilators needed', { n: e.needed })}` : ''}
          </div>
        </div>
        <CollegeBadge abbr={e.college_abbr} color={e.college_color} title={e.college_name} />
      </div>
      {e.subject && <div className="exam-subject">{e.subject}</div>}
      {e.note && <div className="pill pill-amber" style={{ alignSelf: 'flex-start' }}>{e.note}</div>}
      {e.sheet_staffed ? (
        e.site_edited
          ? <div className="sheet-tag edited">{t('Changed on the website – the sheet does not overwrite this hall')}
              {onUseSheet && <button className="btn btn-sm btn-ghost" onClick={onUseSheet}>{t('Use the sheet again')}</button>}</div>
          : <div className="sheet-tag">{t('Invigilators from the Google Sheet')}</div>
      ) : null}
      <div className="slots">
        {slots.map((a, i) => a ? (
          <div key={i} className={`slot ${big && a.committee && a.committee !== slots[i - 1]?.committee ? 'committee-start' : ''}`}
            data-committee={big && a.committee && a.committee !== slots[i - 1]?.committee ? t('Committee {n}', { n: a.committee }) : undefined}>
            <InvigilatorChip name={a.name} abbr={a.abbr} color={a.color} rank={a.rank} />
            <StatusPill status={a.status} compact />
            {onAssign && (
              <span className="slot-actions">
                <button className="icon-btn" title={t("Replace")} onClick={() => onAssign(a)}><RefreshCw size={15} /></button>
                <button className="icon-btn" title={t("Remove")} onClick={() => onUnassign(a)}><X size={15} /></button>
              </span>
            )}
          </div>
        ) : (
          <div key={i} className="slot slot-empty">
            <span className="muted">{t("Empty slot")}</span>
            {onAssign && <button className="btn btn-sm" onClick={() => onAssign(null)}><UserPlus size={14} /> {t("Assign")}</button>}
          </div>
        ))}
      </div>
      {e.warnings.length > 0 && <div className="exam-warn"><AlertTriangle size={14} /> {(e.warning_parts || []).map(([k, v]) => t(k, v)).join(' · ') || e.warnings.join(' · ')}</div>}
      {onEdit && (
        <div className="exam-foot">
          <button className="btn btn-sm btn-ghost" onClick={onEdit}><Pencil size={14} /> {t("Edit")}</button>
          <button className="btn btn-sm btn-ghost t-red" onClick={onDelete}><Trash2 size={14} /> {t("Delete")}</button>
        </div>
      )}
    </div>
  );
}

function ExamForm({ mode, exam, preset, halls, colleges, exams, onClose, onSaved }) {
  const t = useT();
  const act = useAction();
  const [f, setF] = useState(() => exam
    ? { date: exam.date, start_time: exam.start_time, end_time: exam.end_time, college_id: String(exam.college_id), subject: exam.subject, hall_id: String(exam.hall_id) }
    : { date: '', start_time: '09:00', end_time: '11:00', college_id: 'hall', subject: '', ...preset });
  const [sel, setSel] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const set = (k) => (ev) => setF({ ...f, [k]: ev.target.value });

  // halls already used in an overlapping period
  const busyHalls = new Set(exams.filter((x) => x.id !== exam?.id && x.date === f.date && x.start_time < f.end_time && f.start_time < x.end_time).map((x) => x.hall_id));
  const [hq, setHq] = useState('');
  const shownHalls = halls.filter((h) => !hq || h.number.toLowerCase().includes(hq.toLowerCase()));
  const toggle = (id) => { const s = new Set(sel); s.has(id) ? s.delete(id) : s.add(id); setSel(s); };
  const toggleShown = () => {
    const free = shownHalls.filter((h) => !busyHalls.has(h.id)).map((h) => h.id);
    const allOn = free.every((id) => sel.has(id));
    const s = new Set(sel);
    free.forEach((id) => (allOn ? s.delete(id) : s.add(id)));
    setSel(s);
  };

  const save = async (ev) => {
    ev.preventDefault();
    setBusy(true);
    const ok = mode === 'edit'
      ? await act(() => api.put(`/exams/${exam.id}`, f), t("Exam session updated"))
      : await act(() => api.post('/exams', { ...f, hall_ids: [...sel] }), (r) => t('{n} exam session(s) added', { n: r.ids.length }));
    setBusy(false);
    if (ok) { onSaved(); onClose(); }
  };

  return (
    <Modal wide title={mode === 'edit' ? t('Edit exam session') : t('Add exam sessions')} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>{t("Cancel")}</button>
        <button className="btn btn-primary" form="exam-form" disabled={busy || (mode === 'add' && !sel.size)}>
          {mode === 'edit' ? t('Save changes') : t('Add {n} sessions', { n: sel.size || '' })}
        </button>
      </>}>
      <form id="exam-form" onSubmit={save}>
        <div className="form-grid">
          <label className="field"><span>{t("Date")}</span><input type="date" value={f.date} onChange={set('date')} required /></label>
          <label className="field"><span>{t("Start time")}</span><input type="time" value={f.start_time} onChange={set('start_time')} required /></label>
          <label className="field"><span>{t("End time")}</span><input type="time" value={f.end_time} onChange={set('end_time')} required /></label>
          <label className="field"><span>{t("College (designated)")}</span>
            <select value={f.college_id} onChange={set('college_id')} required>
              {mode === 'add' && <option value="hall">{t("Use each hall's default college")}</option>}
              {colleges.map((c) => <option key={c.id} value={c.id}>{c.abbr} – {c.name}</option>)}
            </select>
          </label>
          <label className="field span-2"><span>{t("Subject / course (optional)")}</span><input value={f.subject} onChange={set('subject')} placeholder={t("e.g. Calculus I")} /></label>
          {mode === 'edit' && (
            <label className="field span-2"><span>{t("Hall")}</span>
              <select value={f.hall_id} onChange={set('hall_id')}>
                {halls.map((h) => <option key={h.id} value={h.id} disabled={busyHalls.has(h.id)}>{t("Hall")} {h.number}{busyHalls.has(h.id) ? ` – ${t('in use')}` : ''}</option>)}
              </select>
            </label>
          )}
        </div>
        {mode === 'add' && (
          <>
            <h3 className="h3">{t("Select halls")} <span className="muted small">({sel.size} {t("selected")}{!f.date ? ` – ${t('pick a date first to see halls in use')}` : ''})</span></h3>
            {halls.length === 0 && <p className="muted">{t("No halls yet – import the hall map first.")}</p>}
            <div className="row-between" style={{ marginBottom: 8 }}>
              <label className="search"><Search size={16} /><input placeholder={t("Search hall…")} value={hq} onChange={(e) => setHq(e.target.value)} dir="auto" /></label>
              <button type="button" className="btn btn-sm btn-ghost" onClick={toggleShown}>{t("Toggle all shown")}</button>
            </div>
            <div className="hp-halls">
              {shownHalls.map((h) => {
                const used = busyHalls.has(h.id);
                return (
                  <label key={h.id} className={`hp-hall ${sel.has(h.id) ? 'on' : ''} ${used ? 'used' : ''}`} title={used ? t('Already has an exam in this period') : ''}>
                    <input type="checkbox" disabled={used} checked={sel.has(h.id)} onChange={() => toggle(h.id)} />
                    <span dir="auto">{h.number}</span>
                    {h.college_abbr && <span className="dot" style={{ background: h.college_color }} title={h.college_abbr} />}
                  </label>
                );
              })}
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}

function GenerateModal({ onClose, onDone }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const { toast, confirm } = useUi();
  const run = async (mode) => {
    if (mode === 'all' && !(await confirm({ title: t("Regenerate everything?"), message: t("All current assignments and attendance marks will be cleared and a new distribution created."), danger: true, okText: t("Regenerate") }))) return;
    setBusy(true);
    try {
      const r = await api.post('/assignments/generate', { mode });
      setResult(r); onDone();
      toast(`${r.created} assignments created`);
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const clear = async () => {
    if (!(await confirm({ title: t("Clear all assignments?"), message: t("Every invigilator assignment and attendance mark will be removed."), danger: true, okText: t("Clear all") }))) return;
    setBusy(true);
    try { const r = await api.post('/assignments/clear'); toast(`${r.deleted} assignments cleared`); onDone(); setResult(null); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  return (
    <Modal title={t("Automatic invigilator distribution")} onClose={onClose}
      footer={<button className="btn" onClick={onClose}>{t("Close")}</button>}>
      <ul className="rules">
        <li>{t("Two invigilators per hall.")}</li>
        <li>{t("At least one belongs to the hall's designated college; the second can be from any college.")}</li>
        <li>{t("Committees are spread as evenly as possible (lowest workload first).")}</li>
        <li>{t("Nobody is assigned to two overlapping periods.")}</li>
        <li><b>{t('Halls whose invigilators are written in the Google Sheet are never changed by auto-assign.')}</b></li>
      </ul>
      <div className="gen-options">
        <button className="gen-opt" disabled={busy} onClick={() => run('fill')}>
          <Wand2 size={20} /><b>{t("Fill empty slots")}</b><span className="muted small">{t("Keep current assignments and attendance; only fill what's missing.")}</span>
        </button>
        <button className="gen-opt" disabled={busy} onClick={() => run('all')}>
          <RefreshCw size={20} /><b>{t("Regenerate everything")}</b><span className="muted small">{t("Clear all assignments and attendance marks, then distribute from scratch.")}</span>
        </button>
      </div>
      <button className="btn btn-sm btn-ghost t-red" disabled={busy} onClick={clear}><Eraser size={14} /> {t("Clear all assignments")}</button>
      {busy && <p className="muted">{t("Working…")}</p>}
      {result && (
        <div className={`alert ${result.warnings.length ? 'alert-warn' : 'alert-success'}`}>
          <b>{result.created} {t("assignments created.")}</b> {t("Workload per invigilator now ranges from")} {result.minLoad} {t("to")} {result.maxLoad} committees.
          {result.warnings.length > 0 && <ul className="err-list">{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
          {result.warningCount > result.warnings.length && <p className="small">{t("…and")} {result.warningCount - result.warnings.length} {t("more. Use “Only halls needing attention” on the schedule to see them all.")}</p>}
        </div>
      )}
    </Modal>
  );
}
