import { Link } from 'react-router-dom';
import { Building2, Users, CalendarDays, Wand2, AlertTriangle, UserCheck, UserX, Clock, Upload } from 'lucide-react';
import { useData, Loader, CollegeBadge, fmtDate, fmtRange } from '../components/ui.jsx';
import { useT } from '../i18n.jsx';

function Stat({ icon: Icon, label, value, sub, tone = 'blue' }) {
  const t = useT();
  return (
    <div className={`stat stat-${tone}`}>
      <div className="stat-icon"><Icon size={20} /></div>
      <div>
        <div className="stat-value">{value}</div>
        <div className="stat-label">{t(label)}</div>
        {sub && <div className="stat-sub">{sub}</div>}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const t = useT();
  const state = useData('/stats', { poll: 30000 });
  const s = state.data;
  return (
    <Loader state={state}>
      {s && (
        <>
          <div className="page-head">
            <div>
              <h1>{t("Dashboard")}</h1>
              <p className="muted">{t("Today is")} {fmtDate(s.today, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
            </div>
            <div className="actions">
              <Link to="/import" className="btn"><Upload size={16} /> {t("Import Excel")}</Link>
              <Link to="/schedule" className="btn btn-primary"><Wand2 size={16} /> {t("Schedule & assign")}</Link>
            </div>
          </div>

          {s.pendingRegistrations > 0 && (
            <div className="alert alert-warn">
              <b>{s.pendingRegistrations} {t("invigilator registration")}{s.pendingRegistrations > 1 ? 's' : ''}</b> {t("waiting for your approval –")} <Link to="/invigilators">{t("review now")}</Link>.
            </div>
          )}
          {(s.halls === 0 || s.invigilators === 0) && (
            <div className="alert alert-info">
              <strong>{t("Getting started:")}</strong> {t("on")} <Link to="/import">{t("Excel Import")}</Link> {t("upload the")} <b>{t("invigilators list")}</b> (with their day columns)
              and the <b>{t("exam places & times")}</b>{t(", check the marks on")} <Link to="/duty">{t("Duty Days")}</Link>,
              then click <b>{t("Auto-assign")}</b> {t("in the")} <Link to="/schedule">{t("Exam Schedule")}</Link>.
            </div>
          )}

          <div className="stats-grid">
            <Stat icon={Building2} label="Halls" value={s.halls} sub={s.capacity ? t('{n} seats', { n: s.capacity.toLocaleString() }) : ''} />
            <Stat icon={Users} label="Active invigilators" value={s.invigilators} tone="violet" sub={t('{a} signed in · {b} not yet', { a: s.signedIn, b: s.invigilators - s.signedIn })} />
            <Stat icon={CalendarDays} label="Exam sessions" value={s.exams} sub={t('{n} periods', { n: s.periods })} tone="teal" />
            <Stat icon={AlertTriangle} label="Empty invigilator slots" value={s.emptySlots} tone={s.emptySlots ? 'amber' : 'green'}
              sub={t('{n} assignments made', { n: s.assignments })} />
          </div>

          <div className="grid-2">
            <section className="card">
              <div className="card-head"><h2>{t("Today's attendance")}</h2><Link to="/attendance" className="small-link">{t("Open attendance →")}</Link></div>
              {s.todayExams === 0 ? <p className="muted">{t("No exams scheduled today.")}</p> : (
                <>
                  <p className="muted">{s.todayExams} {t("exam halls today")}</p>
                  <div className="att-bars">
                    <AttRow icon={UserCheck} label="Present" n={s.todayPresent} total={s.todayPresent + s.todayAbsent + s.todayNotChecked} cls="green" />
                    <AttRow icon={UserX} label="Absent" n={s.todayAbsent} total={s.todayPresent + s.todayAbsent + s.todayNotChecked} cls="red" />
                    <AttRow icon={Clock} label="Not checked in" n={s.todayNotChecked} total={s.todayPresent + s.todayAbsent + s.todayNotChecked} cls="gray" />
                  </div>
                </>
              )}
              <hr />
              <h3 className="h3">{t("All-time")}</h3>
              <div className="inline-stats">
                <span><b className="t-green">{s.present}</b> {t("present")}</span>
                <span><b className="t-red">{s.absent}</b> {t("absent")}</span>
                <span><b>{s.notChecked}</b> {t("not checked in")}</span>
              </div>
            </section>

            <section className="card">
              <div className="card-head"><h2>{t("Upcoming periods")}</h2><Link to="/schedule" className="small-link">{t("Full schedule →")}</Link></div>
              {s.upcoming.length === 0 ? <p className="muted">{t("No upcoming exams.")}</p> : (
                <ul className="list">
                  {s.upcoming.map((p) => (
                    <li key={p.date + p.start_time}>
                      <span><b>{fmtDate(p.date)}</b> <span className="muted">· {fmtRange(p.start_time, p.end_time)}</span></span>
                      <span className="pill pill-blue">{p.exams} {t("halls")}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="card">
            <div className="card-head"><h2>{t("Colleges")}</h2></div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{t("College")}</th><th>{t("Name")}</th><th className="num">{t("Invigilators")}</th><th className="num">{t("Exam sessions")}</th><th className="num">{t("Own-college slots per invigilator")}</th></tr></thead>
                <tbody>
                  {s.byCollege.map((c) => (
                    <tr key={c.id}>
                      <td><CollegeBadge abbr={c.abbr} color={c.color} /></td>
                      <td>{c.name}</td>
                      <td className="num">{c.invigilators}</td>
                      <td className="num">{c.exams}</td>
                      <td className="num">{c.exams > 0 && c.invigilators === 0 ? <span className="t-red">{t("no invigilators!")}</span> : c.invigilators ? (c.exams / c.invigilators).toFixed(1) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </Loader>
  );
}

function AttRow({ icon: Icon, label, n, total, cls }) {
  const t = useT();
  const pct = total ? Math.round((n / total) * 100) : 0;
  return (
    <div className="att-row">
      <span className="att-label"><Icon size={16} /> {t(label)}</span>
      <div className="bar"><div className={`bar-fill bg-${cls}`} style={{ width: pct + '%' }} /></div>
      <span className="att-n">{n}</span>
    </div>
  );
}
