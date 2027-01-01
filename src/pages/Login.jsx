import { useEffect, useState } from 'react';
import { GraduationCap, LogIn, UserPlus, CheckCircle2, ArrowLeft } from 'lucide-react';
import { api } from '../api.js';
import { CollegeBadge } from '../components/ui.jsx';
import FindSchedule from './FindSchedule.jsx';
import { useT, PrefToggles } from '../i18n.jsx';

export default function Login({ onLogin }) {
  const t = useT();
  // Invigilators open the site and find their schedule by name; the admin uses "دخول الإدارة".
  const [view, setView] = useState(/^\/(login|admin)/.test(window.location.pathname) ? 'login' : 'loading');
  const [regOpen, setRegOpen] = useState(false);
  const [lookup, setLookup] = useState(false);
  useEffect(() => {
    api.get('/auth/register').then((r) => setRegOpen(r.enabled)).catch(() => {});
    api.get('/public/config').then((r) => { setLookup(r.enabled); setView((v) => (v === 'loading' ? (r.enabled ? 'find' : 'login') : v)); })
      .catch(() => setView((v) => (v === 'loading' ? 'login' : v)));
  }, []);
  if (view === 'loading') return <div className="login-wrap" />;
  if (view === 'find') return <FindSchedule onBack={() => setView('login')} />;
  return (
    <div className="login-wrap">
      <div className="public-bar"><PrefToggles /></div>
      {view === 'login'
        ? <LoginForm onLogin={onLogin} onRegister={regOpen ? () => setView('register') : null} onFind={lookup ? () => setView('find') : null} />
        : <RegisterForm onBack={() => setView('login')} />}
    </div>
  );
}

function Brand() {
  const t = useT();
  return (
    <>
      <img className="login-logo" src={`${import.meta.env.BASE_URL}ecu-logo.png`} alt={t('Egyptian Chinese University')} />
      <h1>{t('Exams Office')}</h1>
      <p className="muted">{t('Exam scheduling & invigilator management')}</p>
    </>
  );
}

function LoginForm({ onLogin, onRegister, onFind }) {
  const t = useT();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await onLogin(username.trim(), password); }
    catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <form className="login-card" onSubmit={submit}>
      <Brand />
      {error && <div className="alert alert-error">{error}</div>}
      <label className="field">
        <span>{t("Username")}</span>
        <input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" required />
      </label>
      <label className="field">
        <span>{t("Password")}</span>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
      </label>
      <button className="btn btn-primary btn-block btn-lg" disabled={busy}>
        <LogIn size={18} /> {busy ? t('Signing in…') : t('Sign in')}
      </button>
      {onFind && (
        <button type="button" className="btn btn-block btn-lg find-btn" onClick={onFind}>
          📅 {t('Invigilators: find your schedule by name')}
        </button>
      )}
      {onRegister ? (
        <button type="button" className="btn btn-ghost btn-block" onClick={onRegister}>
          <UserPlus size={16} /> {t('First time? Create your account')}
        </button>
      ) : <p className="muted small center">{t("Invigilators: use the username and password given by the exams office.")}</p>}
    </form>
  );
}

function RegisterForm({ onBack }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [matches, setMatches] = useState([]);
  const [picked, setPicked] = useState(null);
  const [f, setF] = useState({ username: '', password: '', again: '', phone: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (picked || q.trim().length < 2) { setMatches([]); return; }
    const t = setTimeout(() => api.post('/auth/register/search', { q }).then(setMatches).catch((e) => setError(e.message)), 250);
    return () => clearTimeout(t);
  }, [q, picked]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (f.password !== f.again) return setError(t('The passwords do not match.'));
    setBusy(true);
    try {
      await api.post('/auth/register', { invigilator_id: picked.id, username: f.username.trim(), password: f.password, phone: f.phone });
      setDone(true);
    } catch (err) { setError(err.message); }
    setBusy(false);
  };

  if (done) {
    return (
      <div className="login-card center">
        <CheckCircle2 size={48} className="t-green" style={{ margin: '0 auto' }} />
        <h2 style={{ justifyContent: 'center' }}>{t("Registration sent")}</h2>
        <p>{t("The exams office will approve your account. Then sign in with")} <b>{f.username}</b> {t("and your password.")}</p>
        <button className="btn btn-primary btn-block" onClick={onBack}>{t("Back to sign in")}</button>
      </div>
    );
  }

  return (
    <form className="login-card" onSubmit={submit}>
      <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={onBack}><ArrowLeft size={14} className="flip-rtl" /> {t("Sign in")}</button>
      <h1>{t("Create your account")}</h1>
      <p className="muted" style={{ textAlign: 'center' }}>{t("Find your name in the list from the exams office")}</p>
      {error && <div className="alert alert-error">{error}</div>}
      {!picked ? (
        <>
          <label className="field">
            <span>{t("Your name")}</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Type at least 2 letters")} autoFocus dir="auto" />
          </label>
          <div className="reg-matches">
            {matches.map((m) => (
              <button type="button" key={m.id} className="cand" onClick={() => { setPicked(m); setError(''); }}>
                <span className="cand-name" style={{ borderInlineStartColor: m.color }} dir="auto">{m.name}</span>
                <CollegeBadge abbr={m.abbr} color={m.color} rank={m.rank} />
              </button>
            ))}
            {q.trim().length >= 2 && matches.length === 0 && (
              <p className="muted small center">{t("No matching name without an account. If your name is missing or already registered, contact the exams office.")}</p>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="picked">
            <span dir="auto"><b>{picked.name}</b></span> <CollegeBadge abbr={picked.abbr} color={picked.color} rank={picked.rank} />
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setPicked(null); setQ(''); }}>{t("Change")}</button>
          </div>
          <label className="field">
            <span>{t("Choose a username (English letters/numbers)")}</span>
            <input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} pattern="[a-z0-9._\-]{3,30}" required autoComplete="username" placeholder={t("e.g. ahmed.ali")} />
          </label>
          <label className="field">
            <span>{t("Password (min. 6)")}</span>
            <input type="password" minLength={6} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required autoComplete="new-password" />
          </label>
          <label className="field">
            <span>{t("Repeat password")}</span>
            <input type="password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} required autoComplete="new-password" />
          </label>
          <label className="field">
            <span>{t("Phone (optional, helps the office confirm it's you)")}</span>
            <input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" />
          </label>
          <button className="btn btn-primary btn-block btn-lg" disabled={busy}><UserPlus size={18} /> {busy ? 'Sending…' : 'Register'}</button>
        </>
      )}
    </form>
  );
}
