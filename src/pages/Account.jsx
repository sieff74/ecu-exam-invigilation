import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api } from '../api.js';
import { CollegeBadge, useAction } from '../components/ui.jsx';
import { useT } from '../i18n.jsx';

export default function Account({ me }) {
  const t = useT();
  const act = useAction();
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setErr('');
    if (f.next !== f.again) return setErr(t('The new passwords do not match.'));
    if (await act(() => api.post('/me/password', { current: f.current, next: f.next }), t("Password changed"))) setF({ current: '', next: '', again: '' });
  };
  return (
    <>
      <div className="page-head"><div><h1>{t("My Account")}</h1></div></div>
      <div className="grid-2">
        <section className="card">
          <div className="card-head"><h2>{t("Profile")}</h2></div>
          <dl className="dl">
            <dt>{t("Username")}</dt><dd><code>{me.user.username}</code></dd>
            <dt>{t("Role")}</dt><dd>{me.user.role === 'admin' ? t('Administrator') : t('Invigilator')}</dd>
            {me.invigilator && <><dt>{t("Name")}</dt><dd>{me.invigilator.name}</dd>
              <dt>{t("College")}</dt><dd><CollegeBadge abbr={me.invigilator.abbr} color={me.invigilator.color} rank={me.invigilator.rank} /> {me.invigilator.college_name}</dd></>}
          </dl>
        </section>
        <section className="card">
          <div className="card-head"><h2><KeyRound size={18} /> {t("Change password")}</h2></div>
          <form className="stack" onSubmit={submit}>
            {err && <div className="alert alert-error">{err}</div>}
            <label className="field"><span>{t("Current password")}</span><input type="password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} required autoComplete="current-password" /></label>
            <label className="field"><span>{t("New password (min. 6 characters)")}</span><input type="password" minLength={6} value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} required autoComplete="new-password" /></label>
            <label className="field"><span>{t("Repeat new password")}</span><input type="password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} required autoComplete="new-password" /></label>
            <button className="btn btn-primary">{t("Update password")}</button>
          </form>
        </section>
      </div>
    </>
  );
}
