import { createContext, useContext, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router-dom';
import {
  LayoutDashboard, Upload, CalendarDays, Building2, Users, ClipboardCheck, BarChart3, Settings,
  LogOut, Menu, GraduationCap, KeyRound, CalendarCheck, CalendarRange,
} from 'lucide-react';
import { api, setToken, getToken } from './api.js';
import { UiProvider, Spinner, CollegeBadge } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import ImportPage from './pages/Import.jsx';
import Schedule from './pages/Schedule.jsx';
import Halls from './pages/Halls.jsx';
import Invigilators from './pages/Invigilators.jsx';
import Attendance from './pages/Attendance.jsx';
import Workload from './pages/Workload.jsx';
import DutyDays from './pages/DutyDays.jsx';
import SettingsPage from './pages/Settings.jsx';
import MySchedule from './pages/MySchedule.jsx';
import Account from './pages/Account.jsx';
import { useT, PrefToggles } from './i18n.jsx';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

const ADMIN_NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/import', label: 'Excel Import', icon: Upload },
  { to: '/duty', label: 'Duty Days', icon: CalendarRange },
  { to: '/schedule', label: 'Exam Schedule', icon: CalendarDays },
  { to: '/attendance', label: 'Attendance', icon: ClipboardCheck },
  { to: '/invigilators', label: 'Invigilators', icon: Users },
  { to: '/workload', label: 'Workload', icon: BarChart3 },
  { to: '/halls', label: 'Halls', icon: Building2 },
  { to: '/settings', label: 'Colleges & Settings', icon: Settings },
];
const USER_NAV = [
  { to: '/', label: 'My Schedule', icon: CalendarCheck, end: true },
  { to: '/account', label: 'My Account', icon: KeyRound },
];

function Shell({ me, logout }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const isAdmin = me.user.role === 'admin';
  const nav = isAdmin ? ADMIN_NAV : USER_NAV;
  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand">
          <img src={`${import.meta.env.BASE_URL}ecu-logo.png`} alt={t('Egyptian Chinese University')} />
          <small>{t('Exams Office · Invigilation')}</small>
        </div>
        <nav>
          {nav.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)}>
              <Icon size={18} /> {t(label)}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="who">
            <div className="avatar">{(me.invigilator?.name || me.user.username)[0].toUpperCase()}</div>
            <div>
              <div className="who-name">{me.invigilator?.name || me.user.username}</div>
              <div className="who-role">
                {isAdmin ? t('Administrator') : <CollegeBadge abbr={me.invigilator?.abbr} color={me.invigilator?.color} />}
              </div>
            </div>
          </div>
          {isAdmin && <NavLink to="/account" onClick={() => setOpen(false)} className="small-link"><KeyRound size={14} /> {t("Change password")}</NavLink>}
          <PrefToggles />
          <button className="btn btn-ghost btn-block" onClick={logout}><LogOut size={16} className="flip-rtl" /> {t("Sign out")}</button>
        </div>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <main className="main">
        <header className="topbar">
          <button className="icon-btn mobile-only" onClick={() => setOpen(true)} aria-label={t("Menu")}><Menu /></button>
          <img src={`${import.meta.env.BASE_URL}ecu-icon.png`} alt="" />
          <span className="topbar-title">{isAdmin ? t('Admin Console') : t('Invigilator Portal')}</span>
        </header>
        <div className="content">
          <Routes>
            {isAdmin ? (
              <>
                <Route path="/" element={<Dashboard />} />
                <Route path="/import" element={<ImportPage />} />
                <Route path="/duty" element={<DutyDays />} />
                <Route path="/schedule" element={<Schedule />} />
                <Route path="/attendance" element={<Attendance />} />
                <Route path="/invigilators" element={<Invigilators />} />
                <Route path="/workload" element={<Workload />} />
                <Route path="/halls" element={<Halls />} />
                <Route path="/settings" element={<SettingsPage />} />
              </>
            ) : (
              <Route path="/" element={<MySchedule me={me} />} />
            )}
            <Route path="/account" element={<Account me={me} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}

export default function App() {
  const t = useT();
  const [me, setMe] = useState(null);
  const [checking, setChecking] = useState(!!getToken());

  const loadMe = async () => {
    try { setMe(await api.get('/me')); } catch { setToken(null); setMe(null); }
    setChecking(false);
  };
  useEffect(() => {
    if (getToken()) loadMe();
    const onLogout = () => setMe(null);
    window.addEventListener('auth:logout', onLogout);
    return () => window.removeEventListener('auth:logout', onLogout);
  }, []);

  const login = async (username, password) => {
    const r = await api.post('/auth/login', { username, password });
    setToken(r.token);
    await loadMe();
  };
  const logout = () => { setToken(null); setMe(null); };

  if (checking) return <div className="center-screen"><Spinner /></div>;
  return (
    <UiProvider>
      <AuthCtx.Provider value={{ me, login, logout }}>
        <BrowserRouter>
          {me ? <Shell me={me} logout={logout} /> : <Login onLogin={login} />}
        </BrowserRouter>
      </AuthCtx.Provider>
    </UiProvider>
  );
}
