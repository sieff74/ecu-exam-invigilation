import { CalendarCheck, MapPin, Clock, Users, CheckCircle2, Building2, ExternalLink } from 'lucide-react';
import { api } from '../api.js';
import { useData, Loader, CollegeBadge, StatusPill, Empty, useUi, useAction, fmtDate, hallLabel, fmtRange } from '../components/ui.jsx';
import { useT } from '../i18n.jsx';

export default function MySchedule({ me }) {
  const t = useT();
  const state = useData('/me/schedule', { poll: 60000 });
  const { confirm } = useUi();
  const act = useAction();
  const d = state.data;
  const list = d?.assignments || [];
  const upcoming = list.filter((a) => a.date >= d?.today);
  const past = list.filter((a) => a.date < d?.today);
  const inv = me.invigilator;

  const confirmAttendance = async (a) => {
    if (await confirm({ title: t("Confirm attendance"), message: t('Confirm that you are present at {hall} at {time}?', { hall: hallLabel(a), time: fmtRange(a.start_time, a.end_time) }), okText: "I'm present" }))
      if (await act(() => api.post(`/me/assignments/${a.id}/confirm`), t("Attendance confirmed"))) state.reload();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Welcome,")} {inv?.name}</h1>
          <p className="muted">
            <CollegeBadge abbr={inv?.abbr} color={inv?.color} rank={inv?.rank} /> <bdi>{inv?.college_name}</bdi> · {t('{n} committee(s) assigned', { n: list.length })}
          </p>
        </div>
        {d?.sheetLink && (
          <a className="btn" href={d.sheetLink} target="_blank" rel="noreferrer"><ExternalLink size={16} /> {t("Full exam schedule (Google Sheet)")}</a>
        )}
      </div>
      <Loader state={state}>
        {list.length === 0 ? (
          <Empty icon={CalendarCheck} title={t("No committees assigned yet")}>{t("Your exam invigilation schedule will appear here once the exams office publishes it.")}</Empty>
        ) : (
          <>
            <div className="stats-grid small-stats">
              <div className="stat stat-blue"><div><div className="stat-value">{list.length}</div><div className="stat-label">{t("Total committees")}</div></div></div>
              <div className="stat stat-teal"><div><div className="stat-value">{upcoming.length}</div><div className="stat-label">{t("Upcoming")}</div></div></div>
              <div className="stat stat-green"><div><div className="stat-value">{list.filter((a) => a.status === 'present').length}</div><div className="stat-label">{t("Attended")}</div></div></div>
            </div>
            {upcoming.length > 0 && <h2 className="section-title">{t("Upcoming")}</h2>}
            <div className="my-grid">{upcoming.map((a) => <MyCard key={a.id} a={a} today={d.today} sameDayOnly={d.sameDayOnly} onConfirm={confirmAttendance} />)}</div>
            {past.length > 0 && <h2 className="section-title">{t("Past")}</h2>}
            <div className="my-grid">{past.map((a) => <MyCard key={a.id} a={a} today={d.today} past />)}</div>
          </>
        )}
      </Loader>
    </>
  );
}

function MyCard({ a, today, past, sameDayOnly, onConfirm }) {
  const t = useT();
  const isToday = a.date === today;
  return (
    <div className={`my-card ${isToday ? 'today' : ''} ${past ? 'past' : ''}`} style={{ borderTopColor: a.college_color }}>
      <div className="row-between">
        <div className="my-date">
          {isToday && <span className="pill pill-blue">{t("Today")}</span>}
          <b>{fmtDate(a.date, { weekday: 'long', day: 'numeric', month: 'long' })}</b>
        </div>
        <StatusPill status={a.status} />
      </div>
      <div className="my-line"><Clock size={16} /> {fmtRange(a.start_time, a.end_time)}</div>
      <div className="my-line"><MapPin size={16} /> <b>{hallLabel(a)}</b></div>
      <div className="my-line"><CollegeBadge abbr={a.college_abbr} color={a.college_color} /> <bdi>{a.subject || a.college_name}</bdi></div>
      <div className="my-co">
        <Users size={16} />
        <span>{t("Co-invigilator:")} {a.co_invigilators?.length
          ? a.co_invigilators.map((c, i) => <span key={i} className="co"><b dir="auto">{c.name}</b> <CollegeBadge abbr={c.abbr} color={c.color} rank={c.rank} /> </span>)
          : <span className="muted">{t("not assigned yet")}</span>}</span>
      </div>
      {!past && a.status === 'not_checked' && (
        a.can_confirm
          ? <button className="btn btn-primary btn-block" onClick={() => onConfirm(a)}><CheckCircle2 size={16} /> {t("Confirm attendance")}</button>
          : <div className="muted small center">{sameDayOnly ? t('Attendance confirmation opens on the exam day.') : ''}</div>
      )}
      {a.status === 'present' && a.checked_at && <div className="muted small center">{t('Checked in at {time} on {date}', { time: a.checked_at.slice(11), date: fmtDate(a.checked_at.slice(0, 10)) })}</div>}
    </div>
  );
}
