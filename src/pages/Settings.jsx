import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { api } from '../api.js';
import { useData, Loader, CollegeBadge, useAction } from '../components/ui.jsx';
import { useT } from '../i18n.jsx';

function CollegeRow({ c, onSaved }) {
  const t = useT();
  const act = useAction();
  const [f, setF] = useState(c);
  useEffect(() => setF(c), [c]);
  const dirty = f.name !== c.name || f.abbr !== c.abbr || f.color !== c.color;
  return (
    <tr>
      <td><CollegeBadge abbr={f.abbr || '?'} color={f.color} /></td>
      <td><input value={f.abbr} maxLength={8} style={{ width: 90 }} onChange={(e) => setF({ ...f, abbr: e.target.value.toUpperCase() })} /></td>
      <td><input value={f.name} style={{ width: '100%' }} onChange={(e) => setF({ ...f, name: e.target.value })} /></td>
      <td><input type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} /></td>
      <td className="right">
        <button className="btn btn-sm btn-primary" disabled={!dirty}
          onClick={async () => { if (await act(() => api.put(`/colleges/${c.id}`, f), t('{name} saved', { name: f.abbr }))) onSaved(); }}>
          <Save size={14} /> {t('Save')}
        </button>
      </td>
    </tr>
  );
}

export default function SettingsPage() {
  const t = useT();
  const colleges = useData('/colleges');
  const settings = useData('/settings');
  const act = useAction();
  const sameDay = settings.data?.checkin_same_day_only === '1';
  const selfReg = settings.data?.self_registration === '1';
  const lookup = settings.data?.public_lookup === '1';
  const save = async (key, on) => { if (await act(() => api.put('/settings', { [key]: on ? '1' : '0' }), t("Setting saved"))) settings.reload(); };
  return (
    <>
      <div className="page-head"><div><h1>{t("Colleges & Settings")}</h1><p className="muted">{t("The 8 colleges, their abbreviations and identification colors.")}</p></div></div>
      <section className="card">
        <div className="card-head"><h2>{t("Colleges")}</h2></div>
        <p className="muted small">{t("Abbreviations must match the \"College\" column used in the Excel files.")}</p>
        <Loader state={colleges}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{t("Preview")}</th><th>{t("Abbreviation")}</th><th>{t("Name")}</th><th>{t("Color")}</th><th /></tr></thead>
              <tbody>{colleges.data?.map((c) => <CollegeRow key={c.id} c={c} onSaved={colleges.reload} />)}</tbody>
            </table>
          </div>
        </Loader>
      </section>
      <section className="card">
        <div className="card-head"><h2>{t("Accounts & attendance")}</h2></div>
        <div className="stack">
          <label className="check">
            <input type="checkbox" checked={lookup} disabled={!settings.data} onChange={(e) => save('public_lookup', e.target.checked)} />
            {t("Invigilators can see their schedule by searching their name, without a password (the site opens on this search page)")}
          </label>
          <label className="check">
            <input type="checkbox" checked={selfReg} disabled={!settings.data} onChange={(e) => save('self_registration', e.target.checked)} />
            {t("Invigilators can create their own account by choosing their name from the uploaded list (you approve each one on the Invigilators page)")}
          </label>
          <label className="check">
            <input type="checkbox" checked={sameDay} disabled={!settings.data} onChange={(e) => save('checkin_same_day_only', e.target.checked)} />
            {t("Invigilators can confirm attendance only on the day of the exam")}
          </label>
        </div>
      </section>
    </>
  );
}
