import { useEffect, useState } from 'react';
import { Search, ArrowRight, Clock, MapPin, Users, CalendarCheck, ExternalLink, LogIn, ClipboardList, Building2 } from 'lucide-react';
import { CONTROLS, INSTRUCTIONS, INSTRUCTIONS_TITLE, INSTRUCTIONS_INTRO, INSTRUCTIONS_OUTRO, INSTRUCTIONS_THANKS } from '../ecu-info.js';
import { api } from '../api.js';
import { CollegeBadge, Spinner, fmtDate, hallLabel, fmtRange } from '../components/ui.jsx';
import { useT, PrefToggles } from '../i18n.jsx';
import { lookup } from '../lookup-client.js';

// Vercel: search in the browser from one cached file. Full site: ask the server.
const source = __LOOKUP_ONLY__ ? lookup : {
  colleges: () => api.get('/public/colleges'),
  search: (q, college) => api.post('/public/search', { q, college_id: college || undefined }),
  schedule: (id) => api.get(`/public/schedule/${id}`),
};

const ST = { present: ['Present', 'pill-green'], absent: ['Absent', 'pill-red'] };

/** Public page: an invigilator types their name (Arabic or English), picks it, and sees their whole schedule. No password. */
export default function FindSchedule({ onBack }) {
  const t = useT();
  const [colleges, setColleges] = useState([]);
  const [college, setCollege] = useState('');
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  // the open person lives in the address (#p=…), so the phone's back gesture / Back button returns to the search
  const fromHash = () => { const m = /^#p=([\w-]+)$/.exec(window.location.hash); return m ? { id: m[1] } : null; };
  const [pick, setPick] = useState(fromHash);
  useEffect(() => {
    const onPop = () => { setPick(fromHash()); window.scrollTo(0, 0); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const open = (i) => { window.history.pushState({ p: i.id }, '', `#p=${i.id}`); setPick(i); window.scrollTo(0, 0); };
  const back = () => {
    if (window.history.state?.p) window.history.back(); // same as the phone's back gesture
    else { window.history.replaceState(null, '', window.location.pathname + window.location.search); setPick(null); window.scrollTo(0, 0); }
  };
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => { source.colleges().then(setColleges).catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setList(null); return; }
    const timer = setTimeout(() => source.search(q, college).then(setList).catch((e) => setError(e.message)), __LOOKUP_ONLY__ ? 60 : 250);
    return () => clearTimeout(timer);
  }, [q, college]);
  useEffect(() => {
    if (!pick) { setData(null); return; }
    source.schedule(pick.id).then(setData).catch((e) => setError(e.message));
  }, [pick]);

  return (
    <div className="find-wrap">
      <div className="public-bar"><PrefToggles /></div>
      <div className="find-card">
        <div className="find-head">
          <img src={`${import.meta.env.BASE_URL}ecu-logo.png`} alt={t('Egyptian Chinese University')} />
          <div><h1>{t('Invigilation schedule')}</h1><p className="muted">{t('Type your name and choose your college')}</p></div>
          {onBack && <button className="btn btn-ghost btn-sm" onClick={onBack}><LogIn size={14} /> {t('Admin sign-in')}</button>}
        </div>
        {error && <div className="alert alert-error">{error}</div>}

        {!pick ? (
          <>
            <div className="find-form">
              <label className="field"><span>{t('Name')}</span>
                <div className="search big"><Search size={18} /><input value={q} onChange={(e) => setQ(e.target.value)} autoFocus dir="auto" /></div>
              </label>
              <label className="field"><span>{t('College')}</span>
                <select value={college} onChange={(e) => setCollege(e.target.value)}>
                  <option value="">{t('All colleges')}</option>
                  {colleges.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.abbr})</option>)}
                </select>
              </label>
            </div>
            <div className="find-results">
              {q.trim().length < 2 && <p className="muted center">{t('Type at least 2 letters of your name')}</p>}
              {list && list.length === 0 && <p className="muted center">{t('No name like this – try part of the name only, or change the college')}</p>}
              {list?.map((i) => (
                <button key={i.id} className="find-person" onClick={() => open(i)}>
                  <span className="name-cell" style={{ borderInlineStartColor: i.color }} dir="auto">{i.name}</span>
                  <CollegeBadge abbr={i.abbr} color={i.color} rank={i.rank} /> <span className="muted small">{i.college_name}{i.rank === 'assistant' ? ` · ${t('Assistant lecturer')}` : ''}</span>
                </button>
              ))}
            </div>
          </>
        ) : !data ? <div className="center-pad"><Spinner /></div> : (
          <Schedule data={data} onBack={back} />
        )}
      </div>
      <Controls colleges={colleges} />
      <Instructions />
    </div>
  );
}

function Schedule({ data, onBack }) {
  const t = useT();
  const { invigilator: inv, assignments: list, today } = data;
  const upcoming = list.filter((a) => a.date >= today);
  const past = list.filter((a) => a.date < today);
  // a sideways swipe anywhere on the schedule goes back to the search
  useEffect(() => {
    let x0 = null, y0 = null;
    const start = (e) => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; };
    const end = (e) => {
      if (x0 === null) return;
      const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
      x0 = null;
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) onBack();
    };
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchend', end, { passive: true });
    return () => { window.removeEventListener('touchstart', start); window.removeEventListener('touchend', end); };
  }, [onBack]);
  return (
    <>
      <div className="find-me">
        <button className="btn btn-ghost btn-sm" onClick={onBack}><ArrowRight size={14} className="flip-ltr" /> {t('Search again')}</button>
        <h2 dir="auto">{inv.name}</h2>
        <div><CollegeBadge abbr={inv.abbr} color={inv.color} rank={inv.rank} /> <span className="muted">{inv.college_name}{inv.rank === 'assistant' ? ` · ${t('Assistant lecturer')}` : ''}</span></div>
        <div className="find-stats">
          <span><b>{list.length}</b> {t('committees')}</span>
          <span><b>{upcoming.length}</b> {t('upcoming')}</span>
          <span><b>{new Set(list.map((a) => a.date)).size}</b> {t('days')}</span>
        </div>
        {data.sheetLink && <a className="btn btn-sm" href={data.sheetLink} target="_blank" rel="noreferrer"><ExternalLink size={14} /> {t('Full exam schedule (Google Sheet)')}</a>}
      </div>
      {list.length === 0 && <div className="empty"><CalendarCheck size={34} /><h3>{t('No committees assigned to you yet')}</h3></div>}
      {upcoming.length > 0 && <h3 className="h3">{t('Upcoming committees')}</h3>}
      <div className="find-list">{upcoming.map((a, i) => <Item key={i} a={a} today={today} />)}</div>
      {past.length > 0 && <h3 className="h3">{t('Past committees')}</h3>}
      <div className="find-list past">{past.map((a, i) => <Item key={i} a={a} today={today} />)}</div>
    </>
  );
}

function Item({ a, today }) {
  const t = useT();
  const st = ST[a.status];
  return (
    <div className={`find-item ${a.date === today ? 'today' : ''}`} style={{ borderInlineStartColor: a.college_color }}>
      <div className="row-between">
        <b>{a.date === today && <span className="pill pill-blue">{t('Today')}</span>} {fmtDate(a.date, { weekday: 'long', day: 'numeric', month: 'long' })}</b>
        {st && <span className={`pill ${st[1]}`}>{t(st[0])}</span>}
      </div>
      <div className="find-line"><Clock size={16} /> <span>{fmtRange(a.start_time, a.end_time)}</span></div>
      <div className="find-line"><MapPin size={16} /> <b dir="auto">{hallLabel(a)}</b> <CollegeBadge abbr={a.college_abbr} color={a.college_color} /> <span className="muted small">{a.subject || a.college_name}</span></div>
      {CONTROLS[a.college_abbr] && (
        <div className="find-line"><Building2 size={16} /> {t('Collect the papers from control')} <b dir="ltr">{CONTROLS[a.college_abbr]}</b> <span className="muted small">({a.college_name})</span></div>
      )}
      <div className="find-line"><Users size={16} /> {t('With you in the committee:')}{' '}
        {a.co.length ? a.co.map((c, i) => <span key={i} className="co"><b dir="auto">{c.name}</b> <CollegeBadge abbr={c.abbr} color={c.color} rank={c.rank} /></span>) : <span className="muted">{t('not decided yet')}</span>}
      </div>
    </div>
  );
}

/** Where each college's control is (papers are collected there 20 minutes before the exam). */
function Controls({ colleges }) {
  const t = useT();
  if (!colleges.length) return null;
  return (
    <section className="find-card info-card">
      <h3><Building2 size={18} /> {t('Control rooms')}</h3>
      <div className="control-grid">
        {colleges.filter((c) => CONTROLS[c.abbr]).map((c) => (
          <div key={c.id} className="control-item" style={{ borderInlineStartColor: c.color }}>
            <CollegeBadge abbr={c.abbr} color={c.color} /> <span className="muted small">{c.name}</span>
            <b dir="ltr">{CONTROLS[c.abbr]}</b>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The exams office's instructions (official Arabic text, shown as written in both languages). */
function Instructions() {
  return (
    <section className="find-card info-card instructions" dir="rtl" lang="ar">
      <h3><ClipboardList size={18} /> {INSTRUCTIONS_TITLE}</h3>
      <p>{INSTRUCTIONS_INTRO}</p>
      <ol>{INSTRUCTIONS.map((x, i) => <li key={i}>{ltrBits(x)}</li>)}</ol>
      <p>{INSTRUCTIONS_OUTRO}</p>
      <p className="thanks">{INSTRUCTIONS_THANKS}</p>
    </section>
  );
}

// keep English bits like "(Bubble Sheet)" in one piece inside the Arabic text
const ltrBits = (text) => text.split(/(\([A-Za-z][A-Za-z .-]*\))/).map((part, i) => (i % 2 ? <bdi key={i} dir="ltr">{part}</bdi> : part));
