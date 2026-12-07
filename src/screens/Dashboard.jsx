import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as L from '../lib/logic.js';
import { fmtDate } from '../components/ui.jsx';

const uniq = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b));
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const fmtNum = (n, d = 0) => Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });

/** Animate a number from 0 to its value (instant when the OS asks for less motion). */
function useCountUp(value, ms = 900) {
  const [shown, setShown] = useState(reducedMotion() ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reducedMotion()) { setShown(value); return undefined; }
    const start = performance.now();
    const a = from.current;
    let raf;
    const tick = (t) => {
      const k = Math.min(1, (t - start) / ms);
      const eased = 1 - (1 - k) ** 3;
      setShown(a + (value - a) * eased);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

function CountUp({ value, decimals = 0, suffix = '' }) {
  const v = useCountUp(value);
  return <>{fmtNum(v, decimals)}{suffix}</>;
}

const Icon = ({ d, children }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children || <path d={d} />}</svg>
);
const ICON = {
  mail: <Icon><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7 8 6 8-6" /></Icon>,
  reply: <Icon><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 6 6v4" /></Icon>,
  meeting: <Icon><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M8 3v4M16 3v4M3 10h18M9 15l2 2 4-4" /></Icon>,
  accounts: <Icon><path d="M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 9h5a1 1 0 0 1 1 1v11M3 21h18M8 8h2M8 12h2M8 16h2" /></Icon>,
  spark: <Icon><path d="M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4z" /><path d="M18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></Icon>,
  up: <Icon d="M3 17l6-6 4 4 8-8M15 7h6v6" />,
  down: <Icon d="M3 7l6 6 4-4 8 8M15 17h6v-6" />,
};

function Trend({ value, unit = '%' }) {
  if (value === null || value === undefined) return null;
  const dir = value > 0 ? 'up' : value < 0 ? 'down' : 'flat';
  const text = `${value > 0 ? '+' : ''}${fmtNum(value, Math.abs(value) < 10 && value % 1 ? 1 : 0)}${unit}`;
  return (
    <span className={`trend ${dir === 'up' ? '' : dir}`} title="Compared with the period before">
      {dir !== 'flat' && ICON[dir]}{text}
    </span>
  );
}

function Kpi({ tone, hero, icon, value, decimals, suffix, label, trend, trendUnit, share, note }) {
  return (
    <div className={`kpi ${hero ? 'hero' : ''} ${tone ? `k-${tone}` : ''}`}>
      <div className="kpi-top">
        <span className="kpi-ico">{icon}</span>
        <Trend value={trend} unit={trendUnit} />
      </div>
      <div className="kpi-value"><CountUp value={value} decimals={decimals} suffix={suffix} /></div>
      <div className="kpi-label">{label}</div>
      <div className="kpi-bar" role="presentation"><span style={{ width: `${Math.max(0, Math.min(100, share))}%` }} /></div>
      <div className="kpi-note">{note}</div>
    </div>
  );
}

/* ---------- line chart: emails per day ---------- */

function useWidth(ref) {
  const [w, setW] = useState(640);
  useLayoutEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** Smooth line through the points that never overshoots (monotone cubic). */
function monotonePath(pts) {
  const n = pts.length;
  if (n < 2) return '';
  const dx = [], m = [];
  for (let i = 0; i < n - 1; i++) { dx.push(pts[i + 1].x - pts[i].x); m.push((pts[i + 1].y - pts[i].y) / (dx[i] || 1)); }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i++) {
    t.push(m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]));
  }
  t.push(m[n - 2]);
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${pts[i].x + h},${pts[i].y + t[i] * h} ${pts[i + 1].x - h},${pts[i + 1].y - t[i + 1] * h} ${pts[i + 1].x},${pts[i + 1].y}`;
  }
  return d;
}

function LineChart({ data }) {
  const wrap = useRef(null);
  const line = useRef(null);
  const width = useWidth(wrap);
  const [hover, setHover] = useState(null);
  const H = 240, padL = 34, padR = 12, padT = 16, padB = 28;
  const max = Math.max(1, ...data.map((d) => d.count));
  const step = max <= 4 ? 1 : Math.ceil(max / 4);
  const top = step * Math.ceil(max / step);
  const X = (i) => padL + (i / Math.max(1, data.length - 1)) * (width - padL - padR);
  const Y = (v) => padT + (1 - v / top) * (H - padT - padB);
  const pts = data.map((d, i) => ({ x: X(i), y: Y(d.count) }));
  const path = monotonePath(pts);
  const area = path ? `${path}L${pts.at(-1).x},${Y(0)}L${pts[0].x},${Y(0)}Z` : '';
  const ticks = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  const labelEvery = Math.max(1, Math.ceil(data.length / 6));

  useLayoutEffect(() => {
    if (line.current) line.current.style.setProperty('--len', String(Math.ceil(line.current.getTotalLength())));
  }, [path]);

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * width;
    const i = Math.round(((x - padL) / (width - padL - padR)) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  };
  const total = data.reduce((n, d) => n + d.count, 0);
  const h = hover !== null ? data[hover] : null;

  return (
    <div className="linechart" ref={wrap}>
      <svg viewBox={`0 0 ${width} ${H}`} role="img" aria-label={`Emails sent per day, ${total} in ${data.length} days`}
        onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id="lc-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--series-1)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--series-1)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g className="grid">{ticks.map((v) => <line key={v} x1={padL} x2={width - padR} y1={Y(v)} y2={Y(v)} />)}</g>
        <g className="axis">
          {ticks.map((v) => <text key={v} x={padL - 8} y={Y(v) + 4} textAnchor="end">{v}</text>)}
          {data.map((d, i) => (i % labelEvery === 0 || i === data.length - 1) && (
            <text key={d.date} x={X(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'}>{fmtDate(d.date)}</text>
          ))}
        </g>
        <path className="area" d={area} />
        <path className="line" d={path} ref={line} />
        {h && (
          <g>
            <line className="cross" x1={X(hover)} x2={X(hover)} y1={padT} y2={Y(0)} />
            <circle className="dot" cx={X(hover)} cy={Y(h.count)} r="6" />
          </g>
        )}
      </svg>
      {h && (
        <div className="chart-tip" style={{ left: `${(X(hover) / width) * 100}%`, top: Y(h.count) }}>
          {fmtDate(h.date)}<strong>{h.count} email{h.count === 1 ? '' : 's'}</strong>
        </div>
      )}
    </div>
  );
}

/* ---------- donut: reply outcomes ---------- */

const OUTCOMES = [
  ['positive', 'Interested', 'var(--series-1)'],
  ['neutral', 'Neutral', 'var(--series-3)'],
  ['negative', 'Not interested', 'var(--series-2)'],
];

function Donut({ breakdown, bounces, optouts }) {
  const [hover, setHover] = useState(null);
  const total = OUTCOMES.reduce((n, [k]) => n + breakdown[k], 0);
  const R = 70, C = 2 * Math.PI * R, gap = total > 1 ? 10 : 0;
  let offset = 0;
  const segs = OUTCOMES.map(([k, label, color]) => {
    const len = total ? (breakdown[k] / total) * C : 0;
    const seg = { k, label, color, len, offset };
    offset += len;
    return seg;
  });
  const center = hover ? segs.find((s) => s.k === hover) : null;
  const centerValue = useCountUp(center ? breakdown[center.k] : total);
  return (
    <div className="donut-wrap">
      <div className="donut">
        <svg viewBox="0 0 180 180" role="img" aria-label={`Reply outcomes: ${OUTCOMES.map(([k, l]) => `${l} ${breakdown[k]}`).join(', ')}`}>
          <circle className="ring" cx="90" cy="90" r={R} strokeWidth="18" />
          {segs.filter((s) => s.len > 0).map((s) => {
            const visible = Math.max(0.01, s.len - gap);
            return (
              <circle key={s.k} className={`seg${hover && hover !== s.k ? ' dim' : ''}`} cx="90" cy="90" r={R}
                stroke={s.color} strokeWidth={hover === s.k ? 24 : 18}
                strokeDasharray={`${visible} ${C}`} strokeDashoffset={-s.offset}
                style={{ '--len': visible }}
                onMouseEnter={() => setHover(s.k)} onMouseLeave={() => setHover(null)} />
            );
          })}
        </svg>
        <div className="donut-center">
          <div>
            <strong>{fmtNum(centerValue)}</strong>
            <span>{center ? center.label : total === 1 ? 'reply' : 'replies'}</span>
          </div>
        </div>
      </div>
      <ul className="legend">
        {OUTCOMES.map(([k, label, color]) => (
          <li key={k} onMouseEnter={() => setHover(k)} onMouseLeave={() => setHover(null)}>
            <span className="swatch" style={{ background: color }} />{label}<b>{breakdown[k]}{total ? ` · ${Math.round((breakdown[k] / total) * 100)}%` : ''}</b>
          </li>
        ))}
        <li className="muted-row"><span className="swatch" style={{ background: 'var(--border-strong)' }} />Bounces<b>{bounces}</b></li>
        <li className="muted-row"><span className="swatch" style={{ background: 'var(--border-strong)' }} />Opt-outs<b>{optouts}</b></li>
      </ul>
    </div>
  );
}

/* ---------- screen ---------- */

export default function Dashboard({ store }) {
  const { contacts, activities, settings, queues } = store;
  const [days, setDays] = useState(30);
  const [campaign, setCampaign] = useState('');
  const [industry, setIndustry] = useState('');
  const campaigns = useMemo(() => uniq(contacts.map((c) => c.campaign)), [contacts]);
  const industries = useMemo(() => uniq(contacts.map((c) => c.industry)), [contacts]);
  const stats = useMemo(() => L.computeStats(contacts, activities, { days, campaign, industry }, new Date()), [contacts, activities, days, campaign, industry]);
  const campRows = useMemo(() => L.campaignStats(contacts, activities).slice(0, 6), [contacts, activities]);
  const t = stats.tiles;
  const tr = stats.trend || {};
  const periodDays = stats.perDay.length;
  const capTotal = L.capFor(settings) * periodDays;
  const emailedCompanies = new Set(contacts.filter((c) => (c.step || 0) > 0 && (!campaign || c.campaign === campaign) && (!industry || c.industry === industry))
    .map((c) => L.normaliseCompany(c.company) || `#${c.id}`)).size;
  const funnelMax = Math.max(1, ...stats.funnel.map((f) => f.value));
  const anySent = stats.perDay.some((d) => d.count > 0);
  const periodLabel = days ? `last ${days} days` : 'all time';

  return (
    <div className="screen">
      <div className="panel-head">
        <div>
          <h1>Overview</h1>
          <p className="muted">Your outreach for the {periodLabel}. Everything here is counted from what you logged.</p>
        </div>
        <div className="chips" role="group" aria-label="Period">
          {[[7, '7D'], [30, '30D'], [90, '90D'], [0, 'All']].map(([d, label]) => (
            <button key={d} type="button" className={`chip${days === d ? ' on' : ''}`} aria-pressed={days === d} onClick={() => setDays(d)}>{label}</button>
          ))}
        </div>
      </div>

      {(campaigns.length > 1 || industries.length > 1) && (
        <div className="filters three">
          <span />
          <select aria-label="Campaign" value={campaign} onChange={(e) => setCampaign(e.target.value)}>
            <option value="">All campaigns</option>
            {campaigns.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select aria-label="Industry" value={industry} onChange={(e) => setIndustry(e.target.value)}>
            <option value="">All industries</option>
            {industries.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      )}

      <div className="tiles">
        <Kpi hero icon={ICON.mail} value={t.emailsSent} label="Emails sent" trend={tr.emailsSent}
          share={capTotal ? (t.emailsSent / capTotal) * 100 : 0} note={`${t.firstEmails} first · ${t.followUps} follow-ups`} />
        <Kpi tone="green" icon={ICON.reply} value={t.replyRate} decimals={1} suffix="%" label="Reply rate" trend={tr.replyRate} trendUnit=" pts"
          share={t.replyRate} note={`${t.replies} ${t.replies === 1 ? 'reply' : 'replies'} from ${t.firstEmails} first emails`} />
        <Kpi tone="teal" icon={ICON.meeting} value={t.meetings} label="Meetings booked" trend={tr.meetings}
          share={t.replies ? (t.meetings / t.replies) * 100 : 0} note={t.replies ? `${Math.round((t.meetings / t.replies) * 100)}% of replies became meetings` : 'No replies yet'} />
        <Kpi tone="amber" icon={ICON.accounts} value={t.activeAccounts} label="Accounts in conversation"
          share={emailedCompanies ? (t.activeAccounts / emailedCompanies) * 100 : 0} note={`of ${emailedCompanies} companies emailed`} />
      </div>

      <div className="dash-grid">
        <section className="card span-8">
          <div className="panel-head">
            <div><h2>Emails per day</h2><p>First emails and follow-ups you marked as sent</p></div>
          </div>
          {anySent ? <LineChart data={stats.perDay} /> : <div className="chart-empty"><p>No emails sent in this period yet.<br /><a href="#today">Open Today</a> to send the first ones.</p></div>}
        </section>

        <section className="card span-4">
          <div className="panel-head"><div><h2>Reply outcomes</h2><p>How people answered, {periodLabel}</p></div></div>
          <Donut breakdown={stats.replyBreakdown} bounces={t.bounces} optouts={t.optouts} />
        </section>

        <section className="card span-8">
          <div className="panel-head">
            <div><h2>Campaigns</h2><p>Each import is a campaign; newest activity first</p></div>
            <a className="btn" href="#import">+ Import contacts</a>
          </div>
          {campRows.length === 0 ? <p className="muted">No campaigns yet. <a href="#import">Import a list</a> to start.</p> : (
            <div className="table-scroll">
              <table className="camp-table">
                <thead><tr><th>Campaign</th><th className="num hide-sm">Contacts</th><th className="num">Sent</th><th>Reply rate</th><th className="num hide-sm">Meetings</th></tr></thead>
                <tbody>
                  {campRows.map((r) => (
                    <tr key={r.campaign}>
                      <td>
                        <div className="camp-name">
                          <span className="camp-ico" style={{ background: 'var(--hero)' }}>{r.campaign.slice(0, 1).toUpperCase()}</span>
                          <span>{r.campaign}<small>{r.lastActivityAt ? `Last activity ${fmtDate(r.lastActivityAt)}` : `Added ${fmtDate(r.createdAt)}`}</small></span>
                        </div>
                      </td>
                      <td className="num hide-sm">{fmtNum(r.contacts)}</td>
                      <td className="num">{fmtNum(r.sent)}</td>
                      <td><span className="rate"><span className="rate-bar"><span style={{ width: `${Math.min(100, r.replyRate)}%` }} /></span>{r.emailed ? `${r.replyRate}%` : 'n/a'}</span></td>
                      <td className="num hide-sm">{r.meetings}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card span-4 promo">
          <span className="promo-ico">{ICON.spark}</span>
          <h2>Today&apos;s outreach</h2>
          <p>Drafts are ready to write with AI, review and send from your mailbox.</p>
          <ul className="promo-list">
            <li><b><CountUp value={queues.first.length} /></b>first emails</li>
            <li><b><CountUp value={queues.followups.length} /></b>follow-ups due</li>
            <li><b><CountUp value={queues.linkedin.length} /></b>LinkedIn notes</li>
            <li><b><CountUp value={queues.replies.length} /></b>replies to answer</li>
          </ul>
          <a className="btn ghost-light" href="#today">Open Today</a>
        </section>

        <section className="card span-6">
          <div className="panel-head"><div><h2>Funnel</h2><p>From contacts added to meetings, {periodLabel}</p></div></div>
          <ul className="funnel">
            {stats.funnel.map((f) => (
              <li key={f.label}>
                <span>{f.label}</span>
                <span className="bar-track"><span className="bar" style={{ width: `${(f.value / funnelMax) * 100}%` }} /></span>
                <span className="funnel-value">{f.value}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="card span-6">
          <div className="panel-head"><div><h2>Which angles get replies</h2><p>Each reply is credited to the last email sent before it</p></div></div>
          {stats.angles.length === 0 ? <p className="muted">Nothing sent in this period yet.</p> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Angle</th><th className="num">Sent</th><th className="num">Replies</th><th className="num">Rate</th></tr></thead>
                <tbody>
                  {stats.angles.slice(0, 6).map((r) => (
                    <tr key={r.angle}><td>{r.angle}</td><td className="num">{r.sent}</td><td className="num">{r.replies}</td><td className="num">{r.sent ? `${r.replyRate}%` : 'n/a'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card span-12">
          <div className="panel-head"><div><h2>By industry</h2><p>Who is replying, {periodLabel}</p></div></div>
          {stats.byIndustry.length === 0 ? <p className="muted">Nothing sent in this period yet.</p> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Industry</th><th className="num">Emailed</th><th className="num">Replies</th><th className="num">Reply rate</th><th className="num">Meetings</th></tr></thead>
                <tbody>
                  {stats.byIndustry.map((r) => (
                    <tr key={r.industry}><td>{r.industry}</td><td className="num">{r.emailed}</td><td className="num">{r.replies}</td><td className="num">{r.replyRate}%</td><td className="num">{r.meetings}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
