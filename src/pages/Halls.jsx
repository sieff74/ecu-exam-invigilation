import { useState } from 'react';
import { Plus, Pencil, Trash2, Building2, Search } from 'lucide-react';
import { api } from '../api.js';
import { useData, Loader, Modal, CollegeBadge, Empty, useUi, useAction } from '../components/ui.jsx';
import { useT } from '../i18n.jsx';

export default function Halls() {
  const t = useT();
  const state = useData('/halls');
  const colleges = useData('/colleges');
  const { confirm } = useUi();
  const act = useAction();
  const [edit, setEdit] = useState(null);
  const [q, setQ] = useState('');
  const halls = state.data || [];
  const order = { lecture: 0, drawing: 1, room: 2 };
  const list = halls.filter((h) => !q || h.number.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => order[a.kind || 'room'] - order[b.kind || 'room'] || a.number.localeCompare(b.number, 'en', { numeric: true }));

  const del = async (h) => {
    if (await confirm({ title: t('Delete hall {name}?', { name: h.number }), message: h.exam_count ? t('This hall has {n} exam session(s); they and their assignments will be deleted too.', { n: h.exam_count }) : t('This hall has no exams.'), danger: true, okText: t("Delete") }))
      if (await act(() => api.del(`/halls/${h.id}`), t("Hall deleted"))) state.reload();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Halls")}</h1>
          <p className="muted">{halls.length} {t("halls – created automatically from the exams sheet, by name (A301, B105 رسم, HALL 1 …)")}</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEdit({})}><Plus size={16} /> {t("Add hall")}</button>
      </div>
      <div className="toolbar">
        <label className="search"><Search size={16} /><input placeholder={t("Search hall…")} value={q} onChange={(e) => setQ(e.target.value)} dir="auto" /></label>
      </div>
      <Loader state={state}>
        {halls.length === 0 ? <Empty icon={Building2} title={t("No halls yet")}>{t("They appear here after the exams sheet is synced.")}</Empty> : (
          <div className="hall-grid">
            {list.map((h) => (
              <div key={h.id} className="hall-tile" style={{ borderTopColor: h.college_color || 'var(--border)' }}>
                <div className="row-between">
                  <b dir="auto">{h.number}</b>
                  {h.college_abbr && <CollegeBadge abbr={h.college_abbr} color={h.college_color} />}
                </div>
                {h.kind && h.kind !== 'room' && <span className={`pill ${h.kind === 'lecture' ? 'pill-blue' : 'pill-amber'}`} style={{ alignSelf: 'flex-start' }}>{t(h.kind === 'lecture' ? 'Lecture theatre' : 'Big drawing hall')}</span>}
                <div className="muted small">{h.exam_count} {t("exams")}{h.capacity ? ` · ${t('{n} seats', { n: h.capacity })}` : ''}</div>
                <div className="hall-actions">
                  <button className="icon-btn" title={t("Edit")} onClick={() => setEdit(h)}><Pencil size={14} /></button>
                  <button className="icon-btn bad" title={t("Delete")} onClick={() => del(h)}><Trash2 size={14} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Loader>
      {edit && <HallForm hall={edit} colleges={colleges.data || []} onClose={() => setEdit(null)} onSaved={state.reload} />}
    </>
  );
}

function HallForm({ hall, colleges, onClose, onSaved }) {
  const t = useT();
  const act = useAction();
  const [f, setF] = useState({ number: hall.number || '', capacity: hall.capacity ?? 0, college_id: hall.college_id || '', kind: hall.kind || 'room' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault();
    const ok = hall.id ? await act(() => api.put(`/halls/${hall.id}`, f), t("Hall updated")) : await act(() => api.post('/halls', f), t("Hall added"));
    if (ok) { onSaved(); onClose(); }
  };
  return (
    <Modal title={hall.id ? t('Edit hall {name}', { name: hall.number }) : t('Add hall')} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("Cancel")}</button><button className="btn btn-primary" form="hall-form">{t("Save")}</button></>}>
      <form id="hall-form" className="form-grid" onSubmit={save}>
        <label className="field span-2"><span>{t("Hall name (as written in the sheet)")}</span><input value={f.number} onChange={set('number')} required autoFocus dir="auto" /></label>
        <label className="field span-2"><span>{t("Hall type")}</span>
          <select value={f.kind} onChange={set('kind')}>
            <option value="room">{t("Normal hall")}</option>
            <option value="lecture">{t("Lecture theatre – several committees (لجنة 1، 2 …)")}</option>
            <option value="drawing">{t("Big drawing hall – several committees")}</option>
          </select>
        </label>
        <label className="field"><span>{t("Capacity (optional)")}</span><input type="number" min="0" value={f.capacity} onChange={set('capacity')} /></label>
        <label className="field"><span>{t("Default college (optional)")}</span>
          <select value={f.college_id} onChange={set('college_id')}>
            <option value="">{t("— none —")}</option>
            {colleges.map((c) => <option key={c.id} value={c.id}>{c.abbr} – {c.name}</option>)}
          </select>
        </label>
      </form>
    </Modal>
  );
}
