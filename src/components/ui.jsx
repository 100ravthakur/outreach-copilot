import { useEffect, useState } from 'react';
import * as L from '../lib/logic.js';

export function ScorePill({ score }) {
  return <span className={`pill score ${score.tier}`} title={score.reasons.map((r) => `+${r.points} ${r.text}`).join('\n')}>{score.score} {L.TIER_LABELS[score.tier]}</span>;
}

export function StatusPill({ status }) {
  return <span className={`pill status st-${status}`}>{L.STATUS_LABELS[status] || status}</span>;
}

/** Button that asks "are you sure?" in the page, never with a browser popup. */
export function ConfirmButton({ label, icon, confirmLabel = 'Yes, do it', question, onConfirm, className = 'btn danger', confirmClass = 'btn danger solid', disabled }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>{icon && <Icon name={icon} />}{label}</button>;
  return (
    <span className="confirm" role="alertdialog" aria-label={question}>
      <span className="confirm-q">{question}</span>
      <button type="button" className={confirmClass} onClick={() => { setAsking(false); onConfirm(); }}>{confirmLabel}</button>
      <button type="button" className="btn" autoFocus onClick={() => setAsking(false)}>Cancel</button>
    </span>
  );
}

/** Short message that fades away on its own. */
export function useFlash(ms = 2500) {
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (!msg) return undefined;
    const t = setTimeout(() => setMsg(''), ms);
    return () => clearTimeout(t);
  }, [msg, ms]);
  return [msg, setMsg];
}

export const OUTCOMES = [
  ['positive', 'Interested'],
  ['neutral', 'Neutral'],
  ['negative', 'Not interested'],
  ['bounced', 'Bounced'],
  ['optout', 'Unsubscribe'],
];

export function fmtDate(isoOrDay) {
  if (!isoOrDay) return '';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(isoOrDay) ? new Date(`${isoOrDay}T12:00:00`) : new Date(isoOrDay);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function fmtDateTime(iso) {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

const ICON_PATHS = {
  send: <path d="M21 3 10 14M21 3l-7 18-4-7-7-4z" />,
  check: <path d="m5 12 5 5 9-10" />,
  checks: <path d="m2 12 5 5 9-10M12 17l1 1 9-11" />,
  spark: <><path d="M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4z" /><path d="M18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  refresh: <path d="M20 11a8 8 0 0 0-14.6-4.5L3 9M3 4v5h5M4 13a8 8 0 0 0 14.6 4.5L21 15M21 20v-5h-5" />,
  mail: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7 8 6 8-6" /></>,
  open: <path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></>,
  edit: <path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />,
  reply: <><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 6 6v4" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M8 3v4M16 3v4M3 10h18" /></>,
  linkedin: <><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M8 10v7M8 7v.01M12 17v-4a2 2 0 0 1 4 0v4M12 10v7" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c.8-4 4-6 8-6s7.2 2 8 6" /></>,
  target: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></>,
  palette: <><path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-.5-2 1-2h2a4 4 0 0 0 4-4c0-4.5-4-8-9-8z" /><path d="M7.5 12v.01M10 7.5v.01M15 7.5v.01" /></>,
  plug: <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" />,
  pitch: <path d="M4 5h16v11H9l-5 4z" />,
  puzzle: <path d="M10 4a2 2 0 1 1 4 0v2h4v4h2a2 2 0 1 1 0 4h-2v4h-4v-2a2 2 0 1 0-4 0v2H6v-4H4a2 2 0 1 1 0-4h2V6h4z" />,
  download: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4 19h16" />,
  upload: <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4 19h16" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  skip: <path d="M5 5l9 7-9 7zM18 5v14" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6v.01M4 12v.01M4 18v.01" />,
};
/** Small line icon that takes the colour and size of the text next to it. */
export function Icon({ name }) {
  return (
    <svg className="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {ICON_PATHS[name] || null}
    </svg>
  );
}

/** The current time, refreshed every half minute. */
export function useNow(everyMs = 30000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export function Field({ label, hint, children, wide }) {
  return (
    <label className={`field${wide ? ' wide' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}
