import { useEffect, useMemo, useState } from 'react';
import { Search, AlertTriangle, Ban } from 'lucide-react';
import { api } from '../api.js';
import { Modal, CollegeBadge, Spinner, useUi, fmtDate, fmtRange } from './ui.jsx';
import { useT } from '../i18n.jsx';

/**
 * Pick an invigilator for an exam: either fill an empty slot (assignment = null)
 * or replace the invigilator of an existing assignment.
 */
export default function AssignModal({ exam, assignment, onClose, onDone }) {
  const t = useT();
  const { toast, confirm } = useUi();
  const [list, setList] = useState(null);
  const [q, setQ] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/exams/${exam.id}/candidates${assignment ? `?replacing=${assignment.id}` : ''}`)
      .then(setList).catch((e) => { toast(e.message, 'error'); onClose(); });
  }, [exam.id, assignment]);

  const shown = useMemo(() => (list || []).filter((c) =>
    (showAll || !c.conflict) && (!q || c.name.toLowerCase().includes(q.toLowerCase()) || c.abbr.toLowerCase() === q.toLowerCase())), [list, q, showAll]);

  const choose = async (c, force = false) => {
    setBusy(true);
    try {
      if (assignment) await api.put(`/assignments/${assignment.id}`, { invigilator_id: c.id, force });
      else await api.post('/assignments', { exam_id: exam.id, invigilator_id: c.id, force });
      toast(assignment ? t('{a} replaced by {b}', { a: assignment.name, b: c.name }) : t('{name} assigned', { name: c.name }));
      onDone();
      onClose();
    } catch (e) {
      if (e.data?.needsForce && await confirm({ title: t("College rule"), message: e.message + ' ' + t('Assign anyway?'), okText: t("Assign anyway") })) {
        setBusy(false);
        return choose(c, true);
      }
      toast(e.message, 'error');
    } finally { setBusy(false); }
  };

  return (
    <Modal wide title={assignment ? t('Replace {name}', { name: assignment.name }) : t('Assign invigilator')} onClose={onClose}>
      <div className="assign-ctx">
        <div><b>{t("Hall")} {exam.hall_number}</b>{exam.capacity ? ` · ${t('{n} seats', { n: exam.capacity })}` : ''}</div>
        <div className="muted">{fmtDate(exam.date)} · {fmtRange(exam.start_time, exam.end_time)} · <CollegeBadge abbr={exam.college_abbr} color={exam.college_color} /> {exam.subject}</div>
        {assignment?.status === 'absent' && <div className="pill pill-red" style={{ marginTop: 6 }}>{assignment.name} {t("is marked absent")}</div>}
      </div>
      <div className="row-between" style={{ margin: '12px 0' }}>
        <label className="search">
          <Search size={16} />
          <input placeholder={t("Search name or college abbreviation…")} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        </label>
        <label className="check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> {t("Show busy invigilators")}</label>
      </div>
      {!list ? <div className="center-pad"><Spinner /></div> : (
        <div className="cand-list">
          {shown.length === 0 && <p className="muted center">{t("No available invigilators match.")}</p>}
          {shown.map((c) => (
            <button key={c.id} className={`cand ${c.conflict ? 'cand-busy' : ''}`} disabled={busy || c.conflict} onClick={() => choose(c)}>
              <span className="cand-name" style={{ borderInlineStartColor: c.color }}>{c.name}</span>
              <CollegeBadge abbr={c.abbr} color={c.color} rank={c.rank} />
              {c.sameCollege && <span className="pill pill-blue">{t("Hall's college")}</span>}
              {c.breaksCollegeRule && !c.conflict && <span className="pill pill-amber" title={t("No invigilator from the hall's college would remain")}><AlertTriangle size={12} /> {t("college rule")}</span>}
              {c.conflict && <span className="pill pill-red"><Ban size={12} /> {t("Busy at this time")}</span>}
              {c.offDuty && !c.conflict && <span className="pill pill-gray" title={t("Not marked for this day on the Duty Days page")}>{t("Not marked this day")}</span>}
              <span className="cand-load" title={t("Current total committees")}>{c.load} {t("committees")}</span>
            </button>
          ))}
        </div>
      )}
      <p className="muted small">{t("Sorted by best fit: available first, marked for this day first, hall's college first, lowest workload first. Invigilators already assigned to an overlapping period cannot be selected.")}</p>
    </Modal>
  );
}
