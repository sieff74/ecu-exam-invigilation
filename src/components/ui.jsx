import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { X, CheckCircle2, AlertTriangle, Info } from 'lucide-react';
import { api } from '../api.js';
import { getLang } from '../i18n.jsx';
import { useT, translate } from '../i18n.jsx';

// ───────── data loading hook ─────────
export function useData(url, { poll } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const urlRef = useRef(url);
  urlRef.current = url;
  const reload = useCallback(async () => {
    if (!urlRef.current) return;
    try {
      const d = await api.get(urlRef.current);
      setData(d); setError(null);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { setLoading(true); reload(); }, [url, reload]);
  useEffect(() => {
    if (!poll) return;
    const t = setInterval(reload, poll);
    return () => clearInterval(t);
  }, [poll, reload]);
  return { data, error, loading, reload, setData };
}

// ───────── formatting ─────────
/** "13:00" → "1:00 م" (12-hour clock, ص / م in Arabic, AM / PM in English). */
export function fmtTime(v) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v || ''));
  if (!m) return v || '';
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${translate(h < 12 ? 'AM' : 'PM')}`;
}
/** "13:00", "15:00" → "1:00 م – 3:00 م" */
export const fmtRange = (a, b) => (b ? `${fmtTime(a)} – ${fmtTime(b)}` : fmtTime(a));
export function fmtDate(d, opts = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(getLang() === 'ar' ? 'ar-EG' : 'en-GB', opts);
}
export const hallName = (x) => x.hall_number || x.number;
/** "القاعة A101" · "مدرج B1 · لجنة 2" · "قاعة رسم HALL 1 · لجنة 1" */
export const hallLabel = (x, committee = x.committee) => {
  const hall = hallName(x), kind = x.hall_kind || x.kind || 'room';
  const base = kind === 'lecture' ? translate('Lecture theatre {hall}', { hall }) : kind === 'drawing' ? translate('Drawing hall {hall}', { hall }) : translate('Hall {hall}', { hall });
  return committee ? `${base} · ${translate('Committee {n}', { n: committee })}` : base;
};

// ───────── badges ─────────
// Light colours (pink, light blue, neon green from the sheets) are unreadable as text on white: use them as background.
const isLight = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt((hex || '#000000').slice(i, i + 2), 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.55;
};
/** College code like in the sheets: "CS", and "CS م" for an assistant lecturer (مدرس مساعد). */
export function CollegeBadge({ abbr, color, title, size, rank }) {
  if (!abbr) return <span className="badge badge-muted">—</span>;
  const light = isLight(color);
  const al = rank === 'assistant';
  return (
    <span className={`badge college-badge ${size === 'lg' ? 'badge-lg' : ''}`} title={al ? `${title || abbr} · ${translate('Assistant lecturer')}` : title}
      style={light ? { background: color, color: '#0f172a', borderColor: 'rgba(0,0,0,.18)' } : { background: color + '1a', color, borderColor: color + '55' }}>
      {!light && <span className="dot" style={{ background: color }} />}{abbr}{al && <span className="rank-mark">{translate('AL')}</span>}
    </span>
  );
}

export function InvigilatorChip({ name, abbr, color, rank, children }) {
  return (
    <span className="inv-chip" style={{ borderInlineStartColor: color }}>
      <span className="inv-name">{name}</span>
      <CollegeBadge abbr={abbr} color={color} rank={rank} />
      {children}
    </span>
  );
}

const STATUS = {
  present: { label: 'Present', cls: 'pill-green' },
  absent: { label: 'Absent', cls: 'pill-red' },
  not_checked: { label: 'Not checked in', cls: 'pill-gray' },
};
export function StatusPill({ status, compact }) {
  const t = useT();
  const s = STATUS[status] || STATUS.not_checked;
  const label = t(compact && status === 'not_checked' ? 'Pending' : s.label);
  return <span className={`pill ${s.cls}`} title={t(s.label)}>{label}</span>;
}

export function Empty({ icon: Icon = Info, title, children }) {
  return (
    <div className="empty">
      <Icon size={36} strokeWidth={1.5} />
      <h3>{title}</h3>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export const Spinner = () => <div className="spinner" aria-label={translate("Loading")} />;

export function Loader({ state, children }) {
  if (state.loading && !state.data) return <div className="center-pad"><Spinner /></div>;
  if (state.error && !state.data) return <div className="alert alert-error">{state.error}</div>;
  return children;
}

// ───────── modal ─────────
export function Modal({ title, onClose, children, footer, wide }) {
  const t = useT();
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label={t("Close")}><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ───────── toasts + confirm dialog ─────────
const UiCtx = createContext(null);
export const useUi = () => useContext(UiCtx);

export function UiProvider({ children }) {
  const tr = useT();
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const toast = useCallback((msg, type = 'success') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, msg, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), type === 'error' ? 6000 : 3500);
  }, []);
  const confirm = useCallback((opts) => new Promise((resolve) => setConfirmState({ ...opts, resolve })), []);
  const close = (v) => { confirmState?.resolve(v); setConfirmState(null); };
  return (
    <UiCtx.Provider value={{ toast, confirm }}>
      {children}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.type}`}>
            {t.type === 'error' ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
            <span>{t.msg}</span>
          </div>
        ))}
      </div>
      {confirmState && (
        <Modal title={confirmState.title || tr('Are you sure?')} onClose={() => close(false)}
          footer={<>
            <button className="btn" onClick={() => close(false)}>{tr("Cancel")}</button>
            <button className={`btn ${confirmState.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => close(true)} autoFocus>
              {confirmState.okText || tr('Confirm')}
            </button>
          </>}>
          <p style={{ margin: 0 }}>{confirmState.message}</p>
        </Modal>
      )}
    </UiCtx.Provider>
  );
}

/** Runs an async action with toast feedback. Returns true on success. */
export function useAction() {
  const { toast } = useUi();
  return useCallback(async (fn, success) => {
    try {
      const r = await fn();
      if (success) toast(typeof success === 'function' ? success(r) : success);
      return r ?? true;
    } catch (e) {
      toast(e.message, 'error');
      return false;
    }
  }, [toast]);
}
