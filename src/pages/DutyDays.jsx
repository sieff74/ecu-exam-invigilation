import { useState } from 'react';
import { Search, CalendarRange, Eraser, Check, X } from 'lucide-react';
import { api } from '../api.js';
import { useData, Loader, CollegeBadge, Empty, useUi, useAction, fmtDate, fmtRange, fmtTime } from '../components/ui.jsx';
import { useT, translate } from '../i18n.jsx';

export default function DutyDays() {
  const t = useT();
  const state = useData('/duty', { poll: 30000 });
  const colleges = useData('/colleges');
  const { confirm } = useUi();
  const act = useAction();
  const [college, setCollege] = useState('');
  const [q, setQ] = useState('');
  const [day, setDay] = useState('');
  const d = state.data;

  const allPeriods = d?.periods || [];
  const days = [...new Set(allPeriods.map((p) => p.date))];
  const periods = allPeriods.filter((p) => !day || p.date === day);
  const invs = (d?.invigilators || []).filter((i) => (!college || String(i.college_id) === college) && (!q || i.name.toLowerCase().includes(q.toLowerCase())));
  const groups = [];
  for (const p of periods) {
    const g = groups[groups.length - 1];
    if (g && g.date === p.date) g.periods.push(p); else groups.push({ date: p.date, periods: [p] });
  }

  const toggle = async (inv, p) => {
    const on = !inv.cells[p.key]?.duty;
    state.setData((old) => ({
      ...old,
      invigilators: old.invigilators.map((i) => i.id !== inv.id ? i : {
        ...i, cells: { ...i.cells, [p.key]: { committees: 0, present: 0, absent: 0, pending: 0, ...i.cells[p.key], duty: on } },
      }),
      periods: old.periods.map((x) => x.key === p.key ? { ...x, marked: x.marked + (on ? 1 : -1) } : x),
    }));
    if (!(await act(() => api.put('/duty', { invigilator_id: inv.id, date: p.date, start: p.start, end: p.end, on })))) state.reload();
    else if (!on) state.reload();
  };
  const markPeriod = async (p, on) => {
    const who = college ? colleges.data?.find((c) => String(c.id) === college)?.abbr + ' ' + t('invigilators') : t('all invigilators');
    const when = `${fmtDate(p.date)}${p.start ? ` ${fmtRange(p.start, p.end)}` : ''}`;
    if (!(await confirm({ title: on ? t('Mark whole period') : t('Clear whole period'), message: t(on ? 'Mark {who} for {when}?' : 'Unmark {who} for {when}?', { who, when }), okText: on ? t('Mark') : t('Clear') }))) return;
    if (await act(() => api.post('/duty/period', { date: p.date, start: p.start, end: p.end, on, college_id: college || undefined }), t("Updated"))) state.reload();
  };
  const clearAll = async () => {
    if (await confirm({ title: t("Clear all marks?"), message: t("Every duty mark for every invigilator will be removed. Without marks, anyone can be assigned at any time."), danger: true, okText: t("Clear all") }))
      if (await act(() => api.post('/duty/clear'), t("All marks cleared"))) state.reload();
  };
  const short = allPeriods.filter((p) => p.exams && p.marked < p.need);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Duty Days")}</h1>
          <p className="muted">{t("Who works in which period (1 = on duty). Click a cell to mark or unmark. Auto-assign only uses people marked for that period; people with no marks at all can work any time.")}</p>
        </div>
        {!d?.sheetLinked && <button className="btn btn-ghost t-red" onClick={clearAll}><Eraser size={16} /> {t("Clear all marks")}</button>}
      </div>
      {d?.sheetLinked && (d.writeBack
        ? <div className="alert alert-success">{t("Linked to the Google Sheet in both directions: what you mark here is written into the sheet, and changes in the sheet arrive at the next sync.")}</div>
        : <div className="alert alert-warn">{t("The marks come from the Google Sheet. Edits here are")} <b>{t("replaced at the next sync")}</b> {t("– edit the sheet, or turn on")} <b>{t("Two-way")}</b> {t("on the Excel Import page so edits here are written into the sheet.")}</div>)}
      {short.length > 0 && (
        <div className="alert alert-warn">
          <b>{t('{n} period(s) with fewer people marked than needed', { n: short.length })}</b> {t("(2 per hall):")}{' '}
          {short.slice(0, 6).map((p) => `${fmtDate(p.date, { day: 'numeric', month: 'numeric' })} ${fmtTime(p.start)} (${p.marked}/${p.need})`).join(' · ')}{short.length > 6 ? ' …' : ''}
        </div>
      )}
      <div className="toolbar">
        <select value={day} onChange={(e) => setDay(e.target.value)}>
          <option value="">{t("All days (")}{days.length})</option>
          {days.map((x) => <option key={x} value={x}>{fmtDate(x)}</option>)}
        </select>
        <select value={college} onChange={(e) => setCollege(e.target.value)}>
          <option value="">{t("All colleges")}</option>
          {colleges.data?.map((c) => <option key={c.id} value={c.id}>{c.abbr} – {c.name}</option>)}
        </select>
        <label className="search"><Search size={16} /><input placeholder={t("Search name…")} value={q} onChange={(e) => setQ(e.target.value)} dir="auto" /></label>
        <div className="legend">
          <span><i className="lg lg-duty">1</i> {t("on duty")}</span>
          <span><i className="duty-badge pend static">1</i> {t("committee assigned")}</span>
          <span><i className="duty-badge ok static"><Check size={10} strokeWidth={3} /></i> {t("attended")}</span>
          <span><i className="duty-badge bad static"><X size={10} strokeWidth={3} /></i> {t("absent")}</span>
          <span><i className="lg lg-off" /> {t("assigned while not marked")}</span>
        </div>
      </div>
      <Loader state={state}>
        {!allPeriods.length || !d?.invigilators.length ? (
          <Empty icon={CalendarRange} title={t("Nothing to show yet")}>{t("Import the invigilators sheet and the exam places & times first.")}</Empty>
        ) : (
          <div className="card no-pad">
            <div className="table-wrap duty-wrap">
              <table className="table duty">
                <thead>
                  <tr>
                    <th className="sticky-col" rowSpan={2}>{t("Invigilator")}</th>
                    {groups.map((g) => (
                      <th key={g.date} colSpan={g.periods.length} className="duty-day">
                        {fmtDate(g.date, { weekday: 'short' })} <span className="duty-date">{fmtDate(g.date, { day: 'numeric', month: 'numeric' })}</span>
                      </th>
                    ))}
                    <th className="num" rowSpan={2}>{t("Marks")}</th>
                    <th className="num" rowSpan={2}>{t("Committees")}</th>
                  </tr>
                  <tr>
                    {periods.map((p) => {
                      const low = p.exams > 0 && p.marked < p.need;
                      return (
                        <th key={p.key} className="duty-head">
                          <div className="duty-time">{p.start ? fmtRange(p.start, p.end) : t('all day')}</div>
                          <div className={`duty-need ${low ? 't-red' : p.exams ? 't-green' : ''}`} title={t('{a} halls · {b} invigilators needed · {c} marked', { a: p.exams, b: p.need, c: p.marked })}>
                            {p.exams ? `${p.marked}/${p.need}` : t('no exams')}
                          </div>
                          <div className="duty-btns">
                            <button onClick={() => markPeriod(p, true)} title={t("Mark everyone shown")}>{t("all")}</button>
                            <button onClick={() => markPeriod(p, false)} title={t("Clear this period")}>{t("none")}</button>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {invs.map((i) => {
                    const cells = Object.values(i.cells);
                    return (
                      <tr key={i.id}>
                        <td className="sticky-col">
                          <span className="name-cell" dir="auto" style={{ borderInlineStartColor: i.excel_color || i.color }}>{i.name}</span>
                          <CollegeBadge abbr={i.abbr} color={i.color} rank={i.rank} />
                          {!i.last_login && <span className="dot" title={t("Has not signed in yet")} style={{ background: '#cbd5e1', marginLeft: 6 }} />}
                          {i.unavailable && <span className="pill pill-gray" style={{ marginLeft: 6 }} title={t("No 1 in the sheet – not assigned")}>{t("not available")}</span>}
                        </td>
                        {periods.map((p) => <DutyCell key={p.key} cell={i.cells[p.key]} color={i.color} onClick={() => toggle(i, p)} />)}
                        <td className="num">{cells.filter((c) => c.duty).length}</td>
                        <td className="num"><b>{cells.reduce((s, c) => s + c.committees, 0)}</b></td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td className="sticky-col muted small">{t("Attendance (✓ / ✗ / not yet)")}</td>
                    {periods.map((p) => {
                      const t = d.invigilators.reduce((s, i) => { const c = i.cells[p.key]; if (c) { s.p += c.present; s.a += c.absent; s.n += c.pending; } return s; }, { p: 0, a: 0, n: 0 });
                      return <td key={p.key} className="center small nowrap"><span className="t-green">{t.p}</span>/<span className="t-red">{t.a}</span>/{t.n}</td>;
                    })}
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
      </Loader>
      <p className="muted small">{t("Under each period: people marked / people needed (2 per hall). Red = not enough marked. A grey dot next to a name = that person has never signed in.")}</p>
    </>
  );
}

function DutyCell({ cell, color, onClick }) {
  const t = useT();
  const duty = cell?.duty;
  const n = cell?.committees || 0;
  let badge = null;
  if (n) {
    if (cell.absent) badge = <span className="duty-badge bad"><X size={10} strokeWidth={3} /></span>;
    else if (cell.present === n) badge = <span className="duty-badge ok"><Check size={10} strokeWidth={3} /></span>;
    else badge = <span className="duty-badge pend">{n}</span>;
  }
  const title = [translate(duty ? 'On duty in this period' : 'Not marked'), n ? translate('{n} committee(s): {p} present, {a} absent, {w} not checked in', { n, p: cell.present, a: cell.absent, w: cell.pending }) : translate('no committees')].join(' · ');
  return (
    <td className="duty-td">
      <button className={`duty-cell ${duty ? 'on' : ''} ${n && !duty ? 'off' : ''} ${cell?.absent ? 'absent' : ''}`}
        style={duty ? { background: color + '26', borderColor: color + '80' } : undefined} onClick={onClick} title={title}>
        {duty ? '1' : ''}{badge}
      </button>
    </td>
  );
}
