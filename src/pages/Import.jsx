import { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet, Upload, Download, CheckCircle2, AlertTriangle, Palette, Link2, RefreshCw, Save, ExternalLink } from 'lucide-react';
import { api } from '../api.js';
import { useUi, useData, useAction, Modal, fmtDate } from '../components/ui.jsx';
import { useT } from '../i18n.jsx';

const KINDS = [
  {
    key: 'invigilators', title: "1. Invigilators (TAs) & their days",
    desc: 'One row per person. College = a code in the name like "ريهام محمد (CS)", a College column, or the colour of the name cell. Duty: one column per period (a row of dates + a row of times like "10:00-12:00") or one per day – put 1 where the person is on duty; X or empty = not available. Arabic or English headers.',
    cols: ['إسم المراقب (CS)', 'date row: 23/12/2026', 'time row: 10:00-12:00', '1 / X'],
    replaceWarn: 'Replacing deletes ALL existing invigilators, their accounts and assignments.',
  },
  {
    key: 'exams', title: "2. Exam places & times",
    desc: 'One row per hall per exam: hall, time ("10:00 - 12:00"), college code. Either one tab per day/period with the date in the tab name (e.g. "السبت 26/12 فتره اولي") – no header row needed – or a Date column. Halls not in the hall map are created automatically (A101 = building A, floor 1).',
    cols: ['Hall / القاعة', 'Time / الوقت', 'College code', 'Date (or in tab name)', 'Subject (optional)'],
    defaultCollege: true,
  },
  {
    key: 'halls', title: "Hall map (optional)",
    desc: 'Optional – halls are created automatically from the exams sheet. Use this only to add capacities or a default college: hall name, capacity, college.',
    cols: ['Hall', 'Capacity (optional)', 'College (optional)'],
    replaceWarn: 'Replacing deletes ALL existing halls together with their exam sessions and assignments.',
  },
];

function ImportCard({ kind, colleges }) {
  const t = useT();
  const { toast, confirm } = useUi();
  const input = useRef();
  const [file, setFile] = useState(null);
  const [mode, setMode] = useState('merge');
  const [defCollege, setDefCollege] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [drag, setDrag] = useState(false);
  const [colorStep, setColorStep] = useState(null);
  const [codeStep, setCodeStep] = useState(null);

  const send = async (extra = {}) => {
    setBusy(true); setResult(null);
    try {
      const r = await api.upload(`/import/${kind.key}`, file, { mode, ...(defCollege ? { default_college_id: defCollege } : {}), ...extra });
      if (r.needsColorMap) { setColorStep(r); return; }
      if (r.needsCodeMap) { setCodeStep(r); return; }
      setColorStep(null); setCodeStep(null);
      setResult(r);
      toast(`${t(kind.title).replace(/^\d\.\s*/, '')}: ${t('{a} added, {b} updated', { a: r.created, b: r.updated })}`);
      setFile(null); input.current.value = '';
    } catch (e) {
      setResult({ fatal: e.message });
    } finally { setBusy(false); }
  };
  const run = async () => {
    if (!file) return;
    if (mode === 'replace' && !(await confirm({ title: t("Replace all data?"), message: t(kind.replaceWarn), danger: true, okText: t("Replace") }))) return;
    send();
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2><FileSpreadsheet size={20} className="t-green" /> {t(kind.title)}</h2>
        <button className="btn btn-sm btn-ghost" onClick={() => api.download(`/templates/${kind.key}`, `${kind.key}-template.xlsx`)}>
          <Download size={14} /> {t('Template')}
        </button>
      </div>
      <p className="muted">{t(kind.desc)}</p>
      <div className="col-tags">{kind.cols.map((c) => <code key={c}>{t(c)}</code>)}</div>
      <div
        className={`dropzone ${drag ? 'drag' : ''} ${file ? 'has-file' : ''}`}
        onClick={() => input.current.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]); }}>
        <Upload size={22} />
        <span>{file ? file.name : t('Drop an .xlsx / .csv file here or click to browse')}</span>
        <input ref={input} type="file" accept=".xlsx,.csv,.xls" hidden onChange={(e) => setFile(e.target.files[0] || null)} />
      </div>
      {kind.defaultCollege && (
        <label className="field" style={{ marginBottom: 12 }}>
          <span>{t("College for rows that have none (optional)")}</span>
          <select value={defCollege} onChange={(e) => setDefCollege(e.target.value)}>
            <option value="">{t("— use the College column / the hall's college —")}</option>
            {colleges.map((c) => <option key={c.id} value={c.id}>{c.abbr} – {c.name}</option>)}
          </select>
        </label>
      )}
      <div className="row-between">
        {kind.replaceWarn ? (
          <div className="seg">
            <button className={mode === 'merge' ? 'on' : ''} onClick={() => setMode('merge')}>{t("Add / update")}</button>
            <button className={mode === 'replace' ? 'on' : ''} onClick={() => setMode('replace')}>{t("Replace all")}</button>
          </div>
        ) : <span />}
        <button className="btn btn-primary" disabled={!file || busy} onClick={run}>
          <Upload size={16} /> {busy ? t('Importing…') : t('Import')}
        </button>
      </div>
      {result?.fatal && <div className="alert alert-error">{result.fatal}</div>}
      {result && !result.fatal && (
        <div className={`alert ${result.errors.length ? 'alert-warn' : 'alert-success'}`}>
          <div className="flex-center">
            {result.errors.length ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
            <b>
              {[
                t('{n} rows read', { n: result.rows }), t('{n} added', { n: result.created }), t('{n} updated', { n: result.updated }),
                result.dates ? t('{a} duty marks on {b} days', { a: result.marks, b: result.dates }) : null,
                result.tabs > 1 ? t('{n} tabs', { n: result.tabs }) : null,
                result.hallsCreated ? t('{n} new halls', { n: result.hallsCreated }) : null,
                result.skipped ? t('{n} already existed', { n: result.skipped }) : null,
                t('{n} problems', { n: result.errors.length }),
              ].filter(Boolean).join(' · ')}
            </b>
          </div>
          {result.errors.length > 0 && <ul className="err-list">{result.errors.slice(0, 50).map((e, i) => <li key={i}>{e}</li>)}</ul>}
        </div>
      )}
      {colorStep && <ColorMapModal step={colorStep} colleges={colleges} busy={busy} onClose={() => setColorStep(null)}
        onConfirm={(map, apply) => send({ colorMap: JSON.stringify(map), applyColors: apply ? '1' : '0' })} />}
      {codeStep && <CodeMapModal step={codeStep} colleges={colleges} busy={busy} onClose={() => setCodeStep(null)}
        onConfirm={(map, names, rename) => send({ codeMap: JSON.stringify(map), codeNames: JSON.stringify(names), renameColleges: rename ? '1' : '0' })} />}
    </section>
  );
}

const SHEET_EMPTY = { sheet_auto_assign: '0', sheet_script_url: '', sheet_inv_url: '', sheet_inv_tab: '', sheet_exam_url: '', sheet_exam_tab: '', sheet_auto_minutes: '0', sheet_delete_missing: '0', sheet_exam_default_college: '', public_sheet_link: '' };

function GoogleSheetsCard({ colleges, onChanged }) {
  const t = useT();
  const { toast } = useUi();
  const act = useAction();
  const cfg = useData('/sheets');
  const [f, setF] = useState(SHEET_EMPTY);
  const [busy, setBusy] = useState(false);
  const [colorStep, setColorStep] = useState(null);
  const [codeStep, setCodeStep] = useState(null);
  useEffect(() => { if (cfg.data) setF({ ...SHEET_EMPTY, ...cfg.data }); }, [cfg.data]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target.checked ? '1' : '0') : e.target.value });
  const saved = cfg.data || {};
  const dirty = Object.keys(SHEET_EMPTY).some((k) => (f[k] || '') !== (saved[k] || ''));

  const save = async () => {
    const { status, ...body } = f;
    if (await act(() => api.put('/sheets', body), t("Google Sheets settings saved"))) cfg.reload();
  };
  const sync = async (extra = {}) => {
    setBusy(true);
    try {
      if (dirty) { const { status, ...body } = f; await api.put('/sheets', body); }
      const r = await api.post('/sheets/sync', { kind: 'all', ...extra });
      if (r.results.exams?.needsCodeMap) { setCodeStep(r.results.exams); return; }
      if (r.results.invigilators?.needsColorMap) { setColorStep(r.results.invigilators); return; }
      setColorStep(null); setCodeStep(null);
      onChanged?.();
      const failed = Object.values(r.status).some((x) => !x.ok);
      toast(failed ? t('Sync finished with problems – see below') : t('Synced with Google Sheets'), failed ? 'error' : 'success');
    } catch (e) { toast(e.message, 'error'); }
    finally { setBusy(false); cfg.reload(); }
  };
  const status = saved.status || {};

  return (
    <section className="card gs-card">
      <div className="card-head">
        <h2><Link2 size={20} className="t-green" /> {t("Google Sheets link (live)")}</h2>
        <button className="btn btn-primary" disabled={busy || (!f.sheet_inv_url && !f.sheet_exam_url)} onClick={() => sync()}>
          <RefreshCw size={16} className={busy ? 'spin' : ''} /> {busy ? t('Syncing…') : t('Sync now')}
        </button>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        {t('Instead of uploading files, keep the sheets in Google Sheets and paste their links here. The website reads them (colours, 1-marks and all) by itself, or when you click Sync now.')}
      </p>
      <p className="gs-hint">{t('In Google Sheets click Share → General access → Anyone with the link → Viewer, then copy the link and paste it here.')}</p>
      <div className="gs-grid">
        <label className="field"><span>{t("Invigilators & days sheet (link)")}</span>
          <input value={f.sheet_inv_url} onChange={set('sheet_inv_url')} placeholder={t("https://docs.google.com/spreadsheets/d/…")} dir="ltr" /></label>
        <label className="field"><span>{t("Tab name (empty = first tab)")}</span><input value={f.sheet_inv_tab} onChange={set('sheet_inv_tab')} placeholder={t("e.g. المعيدين")} dir="auto" /></label>
        <label className="field"><span>{t("Exam places & times sheet (link – can be the same file)")}</span>
          <input value={f.sheet_exam_url} onChange={set('sheet_exam_url')} placeholder={t("https://docs.google.com/spreadsheets/d/…")} dir="ltr" /></label>
        <label className="field"><span>{t("Tab name (empty = all tabs, one per day)")}</span><input value={f.sheet_exam_tab} onChange={set('sheet_exam_tab')} placeholder={t("e.g. المواعيد")} dir="auto" /></label>
        <label className="field"><span>{t("College for exam rows that have none")}</span>
          <select value={f.sheet_exam_default_college} onChange={set('sheet_exam_default_college')}>
            <option value="">{t("— use the College column / hall's college —")}</option>
            {colleges.map((c) => <option key={c.id} value={c.id}>{c.abbr} – {c.name}</option>)}
          </select>
        </label>
        <label className="field"><span>{t("Sync automatically")}</span>
          <select value={f.sheet_auto_minutes} onChange={set('sheet_auto_minutes')}>
            <option value="0">{t("Off – only when I click Sync now")}</option>
            <option value="1">{t("Every minute (recommended)")}</option>
            <option value="5">{t("Every 5 minutes")}</option>
            <option value="15">{t("Every 15 minutes")}</option>
            <option value="30">{t("Every 30 minutes")}</option>
            <option value="60">{t("Every hour")}</option>
            <option value="180">{t("Every 3 hours")}</option>
          </select>
        </label>
        <label className="field span-all"><span>{t("Link shown to invigilators in their portal (optional – e.g. a view-only link of the schedule sheet)")}</span>
          <div className="row-inline">
            <input value={f.public_sheet_link} onChange={set('public_sheet_link')} placeholder={t("https://docs.google.com/spreadsheets/d/…/view")} dir="ltr" />
            {f.sheet_exam_url && f.public_sheet_link !== f.sheet_exam_url && (
              <button type="button" className="btn btn-sm" onClick={() => setF({ ...f, public_sheet_link: f.sheet_exam_url })}>{t("Use the exams sheet")}</button>
            )}
          </div>
        </label>
      </div>
      <label className="check" style={{ margin: '4px 0 6px' }}>
        <input type="checkbox" checked={f.sheet_auto_assign === '1'} onChange={set('sheet_auto_assign')} />
        {t('After each sync, fill empty invigilator slots automatically (new halls / new marks get invigilators right away; existing assignments are kept)')}
      </label>
      <label className="check" style={{ margin: '4px 0 12px' }}>
        <input type="checkbox" checked={f.sheet_delete_missing === '1'} onChange={set('sheet_delete_missing')} />
        {t("The exams sheet is the master list: when a row is deleted or its time is changed in the sheet, update the website too (removes those exams and their assignments). Skipped automatically if any row can't be read.")}
      </label>
      <TwoWaySetup value={f.sheet_script_url} onChange={(v) => setF({ ...f, sheet_script_url: v })} enabled={!!f.sheet_inv_url} />
      <div className="row-between">
        <div className="gs-status">
          {['exams', 'invigilators', 'assign'].map((k) => status[k] && (
            <div key={k} className={`gs-st ${status[k].ok ? 'ok' : 'bad'}`}>
              {status[k].ok ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
              <b>{k === 'invigilators' ? t('Invigilators') : k === 'assign' ? t('Auto-assign') : t('Exams')}</b>
              <span className="muted">{status[k].at}</span>
              <span>{status[k].parts ? status[k].parts.map(([key, v]) => t(key, v)).join(' · ') : status[k].message}</span>
              {status[k].errorCount > 0 && (
                <details><summary>{t('{n} row problem(s)', { n: status[k].errorCount })}</summary>
                  <ul className="err-list">{status[k].errors.map((e, i) => <li key={i}>{e}</li>)}</ul></details>
              )}
            </div>
          ))}
        </div>
        <div className="actions">
          {saved.public_sheet_link && <a className="btn btn-ghost" href={saved.public_sheet_link} target="_blank" rel="noreferrer"><ExternalLink size={15} /> {t("Open sheet")}</a>}
          <button className="btn" disabled={!dirty} onClick={save}><Save size={15} /> {t("Save")}</button>
        </div>
      </div>
      {colorStep && <ColorMapModal step={colorStep} colleges={colleges} busy={busy} onClose={() => setColorStep(null)}
        onConfirm={(map, apply) => sync({ colorMap: map, applyColors: apply })} />}
      {codeStep && <CodeMapModal step={codeStep} colleges={colleges} busy={busy} onClose={() => setCodeStep(null)}
        onConfirm={(map, names, rename) => sync({ codeMap: map, codeNames: names, renameColleges: rename })} />}
    </section>
  );
}

function TwoWaySetup({ value, onChange, enabled }) {
  const t = useT();
  const { toast } = useUi();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState(null);
  const show = async () => {
    setOpen(!open);
    if (!code) { try { setCode((await api.get('/sheets/script')).code); } catch (e) { toast(e.message, 'error'); } }
  };
  const copy = () => { navigator.clipboard?.writeText(code); toast(t("Code copied")); };
  const runTest = async () => {
    setTesting(true); setTest(null);
    try { const r = await api.post('/sheets/script/test', { url: value }); setTest({ ok: true, msg: `${t('Connected ✓ – tabs:')} ${r.tabs.join('، ')}` }); }
    catch (e) { setTest({ ok: false, msg: e.message }); }
    setTesting(false);
  };
  return (
    <div className={`twoway ${value ? 'on' : ''}`}>
      <div className="row-between">
        <div>
          <b>{t("Two-way: edits on the website also go into the invigilators sheet")}</b>
          <div className="muted small">{value ? t('On – marking / unmarking a period on Duty Days writes 1 (or empty) into the sheet.') : t('Off – without this, duty edits on the website are replaced by the sheet at the next sync.')}</div>
        </div>
        <button type="button" className="btn btn-sm" disabled={!enabled} onClick={show}>{open ? t('Hide steps') : value ? t('Change') : t('Set up (5 minutes)')}</button>
      </div>
      {open && (
        <div className="twoway-steps">
          <ol>
            <li>{t('Open the invigilators sheet in Google Sheets and choose Extensions → Apps Script.')}</li>
            <li>{t('Delete any code there, paste this code (Copy code button) and press Save 💾.')}</li>
            <li>{t('Click Deploy → New deployment, and from the gear ⚙️ choose Web app.')}</li>
            <li>{t('Choose Execute as: Me and Who has access: Anyone, click Deploy and allow the permissions (Advanced → Go to project).')}</li>
            <li>{t('Copy the Web app URL, paste it below, click Test, then Save.')}</li>
          </ol>
          <div className="code-box">
            <pre dir="ltr">{code || t('Loading…')}</pre>
            <button type="button" className="btn btn-sm btn-primary" onClick={copy} disabled={!code}>{t("Copy code")}</button>
          </div>
          <p className="muted small">{t("The code contains a secret key that only this website knows, so nobody else can write into your sheet through it.")}</p>
        </div>
      )}
      {(open || value) && (
        <div className="row-inline" style={{ marginTop: 8 }}>
          <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={t("https://script.google.com/macros/s/…/exec")} dir="ltr" />
          <button type="button" className="btn btn-sm" disabled={!value || testing} onClick={runTest}>{testing ? t('Testing…') : t('Test')}</button>
        </div>
      )}
      {test && <div className={`gs-st ${test.ok ? 'ok' : 'bad'}`} style={{ marginTop: 6 }}>{test.msg}</div>}
    </div>
  );
}

function CodeMapModal({ step, colleges, busy, onClose, onConfirm }) {
  const t = useT();
  const [map, setMap] = useState(() => {
    // pre-select known codes, then give each remaining code a different free college
    const used = new Set(step.codes.filter((c) => c.guess).map((c) => c.guess));
    const free = colleges.map((c) => c.id).filter((id) => !used.has(id));
    return Object.fromEntries(step.codes.map((c) => [c.code, String(c.guess || free.shift() || '')]));
  });
  const [names, setNames] = useState(() => Object.fromEntries(step.codes.map((c) => [c.code, c.name || ''])));
  const [rename, setRename] = useState(true);
  const chosen = Object.values(map).filter(Boolean);
  const dupes = chosen.length !== new Set(chosen).size;
  return (
    <Modal wide title={<><FileSpreadsheet size={18} /> {t("College codes in your sheet")}</>} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>{t("Cancel")}</button>
        <button className="btn btn-primary" disabled={busy} onClick={() => onConfirm(
          Object.fromEntries(Object.entries(map).map(([k, v]) => [k, Number(v) || 0])),
          Object.fromEntries(Object.entries(names).filter(([, v]) => v.trim())), rename)}>
          {busy ? t('Importing…') : step.tabs > 1 ? t('Import {n} exams from {m} tabs', { n: step.rowCount, m: step.tabs }) : t('Import {n} exams', { n: step.rowCount })}
        </button>
      </>}>
      <p className="muted" style={{ marginTop: 0 }}>
        {t("The sheet uses these college codes. Choose which of the website's 8 colleges each code is. This is asked once – the answer is remembered.")}
      </p>
      <div className="color-map">
        {step.codes.map((c) => (
          <div key={c.code} className="cm-row code-row">
            <span className="cm-swatch code-swatch" style={{ background: c.color || '#e2e8f0' }}><b>{c.code}</b></span>
            <div className="cm-info"><b>{c.count} {t("exams")}</b>{c.known && <span className="muted small">{t("already known")}</span>}</div>
            <select value={map[c.code]} onChange={(e) => setMap({ ...map, [c.code]: e.target.value })}>
              <option value="">{t("— choose college —")}</option>
              {colleges.map((x) => <option key={x.id} value={x.id}>{t("College slot")} {x.id}: {x.abbr} – {x.name}</option>)}
            </select>
            {rename && <input placeholder={t("Full name (optional), e.g. كلية التمريض")} value={names[c.code]} dir="auto"
              onChange={(e) => setNames({ ...names, [c.code]: e.target.value })} />}
          </div>
        ))}
      </div>
      {dupes && <p className="t-amber small">{t("Two codes point to the same college – they will be treated as one college.")}</p>}
      <label className="check">
        <input type="checkbox" checked={rename} onChange={(e) => setRename(e.target.checked)} />
        {t("Make the website's colleges use these codes, the sheet's colours and these names (recommended the first time)")}
      </label>
    </Modal>
  );
}

function ColorMapModal({ step, colleges, busy, onClose, onConfirm }) {
  const t = useT();
  const [map, setMap] = useState(() => Object.fromEntries(step.colors.map((c) => [c.key, c.guess ? String(c.guess) : ''])));
  const [apply, setApply] = useState(false);
  const missing = step.colors.filter((c) => !map[c.key]).length;
  return (
    <Modal wide title={<><Palette size={18} /> {t("Which college is each colour?")}</>} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>{t("Cancel")}</button>
        <button className="btn btn-primary" disabled={busy} onClick={() => onConfirm(Object.fromEntries(Object.entries(map).map(([k, v]) => [k, Number(v) || 0])), apply)}>
          {busy ? t('Importing…') : t('Import {n} people', { n: step.rowCount })}
        </button>
      </>}>
      <p className="muted" style={{ marginTop: 0 }}>
        {t("The file uses colours instead of a College column. Choose the college for each colour once – your choice is remembered for the next uploads.")}
        {step.dates.length > 0 && <> {t('Found')} <b>{step.dates.length} {t("day columns")}</b>: {step.dates.map((d) => fmtDate(d, { day: 'numeric', month: 'short' })).join(', ')}.</>}
      </p>
      <div className="color-map">
        {step.colors.map((c) => (
          <div key={c.key} className="cm-row">
            <span className="cm-swatch" style={{ background: c.hex || 'repeating-linear-gradient(45deg,#ddd 0 4px,#fff 4px 8px)' }} title={c.key} />
            <div className="cm-info">
              <b>{c.count} {t("people")}</b>
              <span className="muted small">{t('e.g.')} {c.samples.join('، ')}</span>
            </div>
            <select value={map[c.key]} onChange={(e) => setMap({ ...map, [c.key]: e.target.value })}>
              <option value="">{t("— choose college —")}</option>
              {colleges.map((x) => <option key={x.id} value={x.id}>{x.abbr} – {x.name}</option>)}
            </select>
          </div>
        ))}
      </div>
      {missing > 0 && <p className="t-amber small">{t('{n} colour(s) without a college: those people are skipped (existing people keep their college).', { n: missing })}</p>}
      <label className="check"><input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} /> {t("Also use these Excel colours as the college colours in the website")}</label>
    </Modal>
  );
}

export default function ImportPage() {
  const t = useT();
  const colleges = useData('/colleges');
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Excel Import")}</h1>
          <p className="muted">{t("Upload the invigilators list with their days, and the exam places & times. Files are read automatically; headers may be Arabic or English, in any order. Uploading an updated file again updates the data.")}</p>
        </div>
        <button className="btn" onClick={() => api.download('/export/schedule?credentials=1', 'exam-schedule-with-accounts.xlsx')}>
          <Download size={16} /> {t('Export schedule + accounts')}
        </button>
      </div>
      <GoogleSheetsCard colleges={colleges.data || []} onChanged={colleges.reload} />
      <h2 className="section-title">{t("Or upload Excel files")}</h2>
      <div className="grid-2">
        {KINDS.map((k) => <ImportCard key={k.key} kind={k} colleges={colleges.data || []} />)}
      </div>
    </>
  );
}
