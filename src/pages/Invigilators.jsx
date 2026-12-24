import { useState } from 'react';
import { Plus, Pencil, Trash2, KeyRound, CalendarDays, Search, Eye, EyeOff, Users, Copy, UserCheck, UserX } from 'lucide-react';
import { api } from '../api.js';
import { useData, Loader, Modal, CollegeBadge, StatusPill, Empty, useUi, useAction, fmtDate, hallLabel, fmtRange } from '../components/ui.jsx';
import { useT } from '../i18n.jsx';

export default function Invigilators() {
  const t = useT();
  const state = useData('/invigilators');
  const colleges = useData('/colleges');
  const regs = useData('/registrations', { poll: 30000 });
  const [account, setAccount] = useState('');
  const { confirm, toast } = useUi();
  const act = useAction();
  const [q, setQ] = useState('');
  const [college, setCollege] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [edit, setEdit] = useState(null);
  const [sched, setSched] = useState(null);

  const list = (state.data || []).filter((i) =>
    (!college || String(i.college_id) === college) &&
    (!account || (account === 'never' ? !i.last_login && !i.registration_id : account === 'pending' ? !!i.registration_id : !!i.last_login)) &&
    (!q || i.name.toLowerCase().includes(q.toLowerCase()) || i.username?.toLowerCase().includes(q.toLowerCase())));

  const del = async (i) => {
    if (await confirm({ title: t('Delete {name}?', { name: i.name }), message: t('Their login account and all {n} assignments will be removed. Affected halls will have empty slots that you can refill with Auto-assign → Fill empty slots.', { n: i.committees }), danger: true, okText: t("Delete") }))
      if (await act(() => api.del(`/invigilators/${i.id}`), t('{name} deleted', { name: i.name }))) state.reload();
  };
  const reset = async (i) => {
    if (!(await confirm({ title: t("Reset password?"), message: t('A new password will be generated for {name} ({user}).', { name: i.name, user: i.username }), okText: t("Reset") }))) return;
    const r = await act(() => api.post(`/invigilators/${i.id}/reset-password`));
    if (r) { toast(t('New password for {user}: {pw}', { user: i.username, pw: r.password })); setShowPw(true); state.reload(); }
  };

  const approve = async (r) => { if (await act(() => api.post(`/registrations/${r.id}/approve`), t("{name} approved – they can sign in now", { name: r.name }))) { regs.reload(); state.reload(); } };
  const reject = async (r) => {
    if (await confirm({ title: t("Reject registration?"), message: t('{name} ({user}) will be removed from the waiting list and can register again.', { name: r.name, user: r.username }), danger: true, okText: t("Reject") }))
      if (await act(() => api.del(`/registrations/${r.id}`), t("Registration rejected"))) { regs.reload(); state.reload(); }
  };
  const all = state.data || [];
  const signedIn = all.filter((i) => i.last_login).length;

  return (
    <>
      {regs.data?.length > 0 && (
        <section className="card card-attn">
          <div className="card-head"><h2><UserPlusIcon /> {t('{n} registration(s) waiting for approval', { n: regs.data.length })}</h2></div>
          <p className="muted small" style={{ marginTop: 0 }}>{t("These people picked their name from your list and chose a username and password. Approve only if it's really them.")}</p>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{t("Name")}</th><th>{t("College")}</th><th>{t("Chosen username")}</th><th>{t("Phone")}</th><th>{t("Requested")}</th><th className="right">{t("Actions")}</th></tr></thead>
              <tbody>
                {regs.data.map((r) => (
                  <tr key={r.id}>
                    <td><b dir="auto">{r.name}</b></td>
                    <td><CollegeBadge abbr={r.abbr} color={r.color} /></td>
                    <td><code>{r.username}</code></td>
                    <td>{r.phone || <span className="muted">—</span>}</td>
                    <td className="muted nowrap">{r.created_at}</td>
                    <td className="right nowrap">
                      <button className="btn btn-sm btn-primary" onClick={() => approve(r)}><UserCheck size={14} /> {t("Approve")}</button>{' '}
                      <button className="btn btn-sm btn-ghost t-red" onClick={() => reject(r)}><UserX size={14} /> {t("Reject")}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <div className="page-head">
        <div>
          <h1>{t("Invigilators")}</h1>
          <p className="muted">{t('{a} invigilators · {b} have signed in · {c} not yet', { a: all.length, b: signedIn, c: all.length - signedIn })}</p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => api.download('/export/schedule?credentials=1', 'invigilator-accounts.xlsx')}>{t("Export accounts")}</button>
          <button className="btn btn-primary" onClick={() => setEdit({})}><Plus size={16} /> {t("Add invigilator")}</button>
        </div>
      </div>
      <div className="toolbar">
        <select value={college} onChange={(e) => setCollege(e.target.value)}>
          <option value="">{t("All colleges")}</option>
          {colleges.data?.map((c) => <option key={c.id} value={c.id}>{c.abbr} – {c.name}</option>)}
        </select>
        <select value={account} onChange={(e) => setAccount(e.target.value)}>
          <option value="">{t("All accounts")}</option>
          <option value="active">{t("Signed in")}</option>
          <option value="pending">{t("Waiting for approval")}</option>
          <option value="never">{t("Never signed in")}</option>
        </select>
        <label className="search"><Search size={16} /><input placeholder={t("Search name or username…")} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <button className="btn btn-ghost btn-sm" onClick={() => setShowPw(!showPw)}>{showPw ? <EyeOff size={14} /> : <Eye size={14} />} {showPw ? t('Hide initial passwords') : t('Show initial passwords')}</button>
      </div>
      <Loader state={state}>
        {state.data?.length === 0 ? (
          <Empty icon={Users} title={t("No invigilators yet")}>{t("Import the invigilators Excel list or add them one by one.")}</Empty>
        ) : (
          <div className="card no-pad">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>{t("Name")}</th><th>{t("College")}</th><th>{t("Account")}</th><th>{t("Username")}</th><th>{t("Initial password")}</th>
                    <th className="num">{t("Days")}</th><th className="num">{t("Committees")}</th><th className="num">{t("Present")}</th><th className="num">{t("Absent")}</th><th className="right">{t("Actions")}</th></tr>
                </thead>
                <tbody>
                  {list.map((i) => (
                    <tr key={i.id} className={i.active ? '' : 'row-muted'}>
                      <td><span className="name-cell" dir="auto" style={{ borderInlineStartColor: i.excel_color || i.color }}>{i.name}</span>{!i.active && <span className="pill pill-gray">{t("disabled")}</span>}</td>
                      <td><CollegeBadge abbr={i.abbr} color={i.color} title={i.college_name} rank={i.rank} /></td>
                      <td>{i.registration_id ? <span className="pill pill-amber">{t("Waiting approval")}</span>
                        : i.last_login ? <span className="pill pill-green" title={t('Last sign-in {at}', { at: i.last_login })}>{t("Signed in")}</span>
                        : <span className="pill pill-gray">{t("Never signed in")}</span>}</td>
                      <td><code>{i.username}</code></td>
                      <td>{i.initial_password
                        ? (showPw ? <span className="nowrap"><code>{i.initial_password}</code> <button className="icon-btn" title={t("Copy")} onClick={() => { navigator.clipboard?.writeText(`${i.username} / ${i.initial_password}`); toast(t("Copied")); }}><Copy size={13} /></button></span> : <span className="muted">••••••</span>)
                        : <span className="muted small">{t("changed by user")}</span>}</td>
                      <td className="num" title={t("Days marked on the Duty Days page (empty = any day)")}>{i.duty_days || <span className="muted">{t("any")}</span>}</td>
                      <td className="num"><b>{i.committees}</b></td>
                      <td className="num t-green">{i.present}</td>
                      <td className="num t-red">{i.absent}</td>
                      <td className="right nowrap">
                        <button className="icon-btn" title={t("View schedule")} onClick={() => setSched(i)}><CalendarDays size={16} /></button>
                        <button className="icon-btn" title={t("Edit")} onClick={() => setEdit(i)}><Pencil size={16} /></button>
                        <button className="icon-btn" title={t("Reset password")} onClick={() => reset(i)}><KeyRound size={16} /></button>
                        <button className="icon-btn bad" title={t("Delete")} onClick={() => del(i)}><Trash2 size={16} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Loader>
      {edit && <InvForm inv={edit} colleges={colleges.data || []} onClose={() => setEdit(null)} onSaved={state.reload} />}
      {sched && <ScheduleModal inv={sched} onClose={() => setSched(null)} />}
    </>
  );
}

function InvForm({ inv, colleges, onClose, onSaved }) {
  const t = useT();
  const act = useAction();
  const isNew = !inv.id;
  const [f, setF] = useState({ name: inv.name || '', college_id: inv.college_id || colleges[0]?.id || '', username: inv.username || '', active: inv.active ?? 1 });
  const save = async (e) => {
    e.preventDefault();
    const ok = isNew
      ? await act(() => api.post('/invigilators', f), t("Invigilator added – an account was created"))
      : await act(() => api.put(`/invigilators/${inv.id}`, f), t("Invigilator updated"));
    if (ok) { onSaved(); onClose(); }
  };
  return (
    <Modal title={isNew ? t('Add invigilator') : t('Edit {name}', { name: inv.name })} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("Cancel")}</button><button className="btn btn-primary" form="inv-form">{t("Save")}</button></>}>
      <form id="inv-form" onSubmit={save} className="stack">
        <label className="field"><span>{t("Full name")}</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required autoFocus /></label>
        <label className="field"><span>{t("College")}</span>
          <select value={f.college_id} onChange={(e) => setF({ ...f, college_id: e.target.value })}>
            {colleges.map((c) => <option key={c.id} value={c.id}>{c.abbr} – {c.name}</option>)}
          </select>
        </label>
        {!isNew && (
          <>
            <label className="field"><span>{t("Username")}</span><input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></label>
            <label className="check"><input type="checkbox" checked={!!f.active} onChange={(e) => setF({ ...f, active: e.target.checked ? 1 : 0 })} /> {t("Active (disabled invigilators cannot sign in and are skipped by auto-assign)")}</label>
          </>
        )}
        {isNew && <p className="muted small">{t("A username and password are generated automatically and shown in the list.")}</p>}
      </form>
    </Modal>
  );
}

function ScheduleModal({ inv, onClose }) {
  const t = useT();
  const state = useData(`/invigilators/${inv.id}/schedule`);
  return (
    <Modal wide title={<>{inv.name} <CollegeBadge abbr={inv.abbr} color={inv.color} rank={inv.rank} /></>} onClose={onClose}>
      <Loader state={state}>
        {state.data?.length === 0 ? <p className="muted">{t("No committees assigned.")}</p> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{t("Date")}</th><th>{t("Time")}</th><th>{t("Hall")}</th><th>{t("College")}</th><th>{t("Co-invigilator")}</th><th>{t("Status")}</th></tr></thead>
              <tbody>
                {state.data?.map((a) => (
                  <tr key={a.id}>
                    <td className="nowrap">{fmtDate(a.date)}</td>
                    <td className="nowrap">{fmtRange(a.start_time, a.end_time)}</td>
                    <td><b>{hallLabel(a)}</b></td>
                    <td><CollegeBadge abbr={a.college_abbr} color={a.college_color} /></td>
                    <td>{a.co_invigilator || <span className="muted">—</span>}</td>
                    <td><StatusPill status={a.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">{t("Total committees:")} <b>{state.data?.length ?? 0}</b></p>
      </Loader>
    </Modal>
  );
}

const UserPlusIcon = () => <UserCheck size={18} className="t-amber" />;
