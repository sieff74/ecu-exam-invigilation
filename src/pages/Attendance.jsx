import { useEffect, useMemo, useState } from 'react';
import { Check, X, RotateCcw, RefreshCw, History, ClipboardCheck } from 'lucide-react';
import { api } from '../api.js';
import { useData, Loader, CollegeBadge, StatusPill, Empty, useAction, fmtDate, hallLabel, fmtRange } from '../components/ui.jsx';
import AssignModal from '../components/AssignModal.jsx';
import { useT } from '../i18n.jsx';

const ACTIONS = {
  present: 'Present', absent: 'Absent', not_checked: 'Reset', replaced: 'Replaced', replaced_absent: 'Absent → replaced',
  assigned: 'Assigned', removed: 'Removed', generate: 'Auto-assign', generate_reset: 'Reset', cleared: 'Cleared',
  import_halls: 'Import', import_invigilators: 'Import', import_exams: 'Import', period_deleted: 'Deleted', invigilator_deleted: 'Deleted',
  use_sheet: 'Back to sheet', registered: 'Registration', registration_approved: 'Approved', registration_rejected: 'Rejected', duty_cleared: 'Cleared',
};
const ACTION_CLS = { present: 'pill-green', absent: 'pill-red', replaced_absent: 'pill-red', replaced: 'pill-amber', assigned: 'pill-blue' };

export default function Attendance() {
  const t = useT();
  const [tab, setTab] = useState('today');
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Attendance")}</h1>
          <p className="muted">{t("Monitor check-ins, mark absences and replace absent invigilators. Updates automatically.")}</p>
        </div>
        <div className="seg">
          <button className={tab === 'today' ? 'on' : ''} onClick={() => setTab('today')}><ClipboardCheck size={15} /> {t("Monitor")}</button>
          <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}><History size={15} /> {t("History")}</button>
        </div>
      </div>
      {tab === 'today' ? <Monitor /> : <HistoryView />}
    </>
  );
}

function Monitor() {
  const t = useT();
  const all = useData('/exams', { poll: 20000 });
  const me = useData('/me');
  const act = useAction();
  const [date, setDate] = useState('');
  const [period, setPeriod] = useState('');
  const [status, setStatus] = useState('');
  const [replace, setReplace] = useState(null);

  const exams = all.data || [];
  const dates = useMemo(() => [...new Set(exams.map((e) => e.date))], [exams]);
  useEffect(() => {
    if (!date && dates.length && me.data) {
      const t = me.data.today;
      setDate(dates.includes(t) ? t : dates.find((d) => d >= t) || dates[dates.length - 1]);
    }
  }, [dates, me.data]);
  const dayExams = exams.filter((e) => e.date === date);
  const periods = [...new Set(dayExams.map((e) => `${e.start_time}-${e.end_time}`))];
  const rows = dayExams
    .filter((e) => !period || `${e.start_time}-${e.end_time}` === period)
    .flatMap((e) => e.assignments.map((a) => ({ exam: e, a })))
    .filter((r) => !status || r.a.status === status);
  const counts = dayExams.filter((e) => !period || `${e.start_time}-${e.end_time}` === period).flatMap((e) => e.assignments).reduce((c, a) => ({ ...c, [a.status]: (c[a.status] || 0) + 1 }), {});

  const mark = async (a, s) => { if (await act(() => api.put(`/assignments/${a.id}/status`, { status: s }), `${a.name}: ${t(s === 'present' ? 'Present' : s === 'absent' ? 'Absent' : 'Not checked in')}`)) all.reload(); };

  return (
    <Loader state={all}>
      {exams.length === 0 ? <Empty title={t("No exams scheduled")} /> : (
        <>
          <div className="toolbar">
            <select value={date} onChange={(e) => { setDate(e.target.value); setPeriod(''); }}>
              {dates.map((d) => <option key={d} value={d}>{fmtDate(d)}{d === me.data?.today ? ` (${t('today')})` : ''}</option>)}
            </select>
            <select value={period} onChange={(e) => setPeriod(e.target.value)}>
              <option value="">{t("All periods")}</option>
              {periods.map((p) => <option key={p} value={p}>{fmtRange(...p.split('-'))}</option>)}
            </select>
            <div className="seg">
              <button className={!status ? 'on' : ''} onClick={() => setStatus('')}>{t("All")}</button>
              <button className={status === 'present' ? 'on' : ''} onClick={() => setStatus('present')}>{t("Present")} <b>{counts.present || 0}</b></button>
              <button className={status === 'absent' ? 'on' : ''} onClick={() => setStatus('absent')}>{t("Absent")} <b>{counts.absent || 0}</b></button>
              <button className={status === 'not_checked' ? 'on' : ''} onClick={() => setStatus('not_checked')}>{t("Not checked in")} <b>{counts.not_checked || 0}</b></button>
            </div>
            <button className="btn btn-ghost btn-sm" onClick={all.reload}><RefreshCw size={14} /> {t("Refresh")}</button>
          </div>
          <div className="card no-pad">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>{t("Time")}</th><th>{t("Hall")}</th><th>{t("Exam college")}</th><th>{t("Invigilator")}</th><th>{t("Status")}</th><th className="right">{t("Actions")}</th></tr>
                </thead>
                <tbody>
                  {rows.length === 0 && <tr><td colSpan={6} className="muted center">{t("No assignments match.")}</td></tr>}
                  {rows.map(({ exam: e, a }) => (
                    <tr key={a.id} className={a.status === 'absent' ? 'row-absent' : ''}>
                      <td className="nowrap">{fmtRange(e.start_time, e.end_time)}</td>
                      <td><b>{e.hall_number}</b>{a.committee ? <div className="muted tiny">{t('Committee {n}', { n: a.committee })}</div> : null}</td>
                      <td><CollegeBadge abbr={e.college_abbr} color={e.college_color} /></td>
                      <td><span className="nowrap">{a.name}</span> <CollegeBadge abbr={a.abbr} color={a.color} rank={a.rank} /></td>
                      <td><StatusPill status={a.status} />{a.checked_at && <div className="muted tiny">{a.checked_at.slice(11)}</div>}</td>
                      <td className="right nowrap">
                        <button className="icon-btn ok" title={t("Mark present")} disabled={a.status === 'present'} onClick={() => mark(a, 'present')}><Check size={16} /></button>
                        <button className="icon-btn bad" title={t("Mark absent")} disabled={a.status === 'absent'} onClick={() => mark(a, 'absent')}><X size={16} /></button>
                        <button className="icon-btn" title={t("Reset to not checked in")} disabled={a.status === 'not_checked'} onClick={() => mark(a, 'not_checked')}><RotateCcw size={15} /></button>
                        <button className={`btn btn-sm ${a.status === 'absent' ? 'btn-danger' : 'btn-ghost'}`} onClick={() => setReplace({ exam: e, assignment: a })}>
                          <RefreshCw size={14} /> {t('Replace')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
      {replace && <AssignModal {...replace} onClose={() => setReplace(null)} onDone={all.reload} />}
    </Loader>
  );
}

function HistoryView() {
  const t = useT();
  const [filter, setFilter] = useState('attendance');
  const state = useData('/history', { poll: 30000 });
  const list = (state.data || []).filter((l) =>
    filter === 'all' ? true : filter === 'attendance' ? ['present', 'absent', 'not_checked', 'replaced', 'replaced_absent'].includes(l.action) : !['present', 'absent', 'not_checked', 'replaced', 'replaced_absent'].includes(l.action));
  return (
    <>
      <div className="toolbar">
        <div className="seg">
          <button className={filter === 'attendance' ? 'on' : ''} onClick={() => setFilter('attendance')}>{t("Attendance & replacements")}</button>
          <button className={filter === 'other' ? 'on' : ''} onClick={() => setFilter('other')}>{t("Assignments & imports")}</button>
          <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>{t("Everything")}</button>
        </div>
      </div>
      <Loader state={state}>
        <div className="card no-pad">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{t("When")}</th><th>{t("Event")}</th><th>{t("Invigilator")}</th><th>{t("Details")}</th><th>{t("By")}</th></tr></thead>
              <tbody>
                {list.length === 0 && <tr><td colSpan={5} className="muted center">{t("No history yet.")}</td></tr>}
                {list.map((l) => (
                  <tr key={l.id}>
                    <td className="nowrap muted">{l.at}</td>
                    <td><span className={`pill ${ACTION_CLS[l.action] || 'pill-gray'}`}>{t(ACTIONS[l.action] || l.action)}</span></td>
                    <td>{l.invigilator_name ? <span className="nowrap">{l.invigilator_name} <CollegeBadge abbr={l.abbr} color={l.color} /></span> : <span className="muted">—</span>}</td>
                    <td>{l.detail}</td>
                    <td className="muted">{l.actor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Loader>
    </>
  );
}
