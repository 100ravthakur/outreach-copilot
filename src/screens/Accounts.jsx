import { useEffect, useMemo, useState } from 'react';
import * as L from '../lib/logic.js';
import * as actions from '../actions.js';
import ContactDrawer from '../components/ContactDrawer.jsx';
import { ScorePill, StatusPill, fmtDate, fmtDateTime } from '../components/ui.jsx';

const PAGE = 50;
const STATES = {
  talking: ['In conversation', 'good'],
  paused: ['Paused', 'warn'],
  active: ['In outreach', ''],
  done: ['Finished', ''],
};
const SORTS = {
  activity: ['Latest activity', (a, b) => String(b.lastActivityAt || '').localeCompare(String(a.lastActivityAt || ''))],
  due: ['Follow-up due first', (a, b) => (a.nextFollowUpAt || '9999').localeCompare(b.nextFollowUpAt || '9999')],
  score: ['Best score', (a, b) => b.bestScore - a.bestScore],
  replies: ['Most replies', (a, b) => b.replies - a.replies || b.meetings - a.meetings],
  name: ['Company A-Z', (a, b) => a.name.localeCompare(b.name)],
};

function AccountDetail({ account, store, onOpen }) {
  const [msg, setMsg] = useState('');
  const r = account.research;
  const resume = async () => {
    const res = await actions.resumeCompany(account.contacts[0].id);
    setMsg(`${res.resumed} contact${res.resumed === 1 ? '' : 's'} back in the queue.`);
    store.reload();
  };
  return (
    <div className="account-detail">
      {account.counts.paused > 0 && (
        <p className="notice warn">
          {account.counts.paused} paused because someone at this company replied. Their follow-ups are on hold.{' '}
          <button type="button" className="btn small" onClick={resume}>Resume this company</button>
        </p>
      )}
      {msg && <p className="notice good" role="status">{msg}</p>}
      <div className="account-grid">
        <section>
          <h3>Research</h3>
          {r ? (
            <>
              <p className="muted">Web search · {fmtDateTime(r.at)}</p>
              {r.summary && <p>{r.summary}</p>}
              {r.opportunity && <p><strong>Opportunity:</strong> {r.opportunity}</p>}
              {r.facts?.length > 0 && (
                <ul className="account-facts">
                  {r.facts.slice(0, 5).map((f) => (
                    <li key={`${f.text}|${f.source?.url || ''}`}>
                      {f.text}{f.date ? ` (${f.date})` : ''}
                      {f.source && <> · <a href={f.source.url} target="_blank" rel="noopener noreferrer">{L.sourceDomain(f.source.url)}</a></>}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : <p className="muted">No web research yet. Open a contact below and click "Search the web".</p>}
        </section>
        <section>
          <h3>People ({account.contacts.length})</h3>
          <ul className="account-people">
            {account.contacts.map((c) => (
              <li key={c.id}>
                <button type="button" className="linklike" onClick={() => onOpen(c.id)}>{L.fullName(c)}</button>
                <span className="muted"> · {c.title || 'No title'}</span>
                <div className="pills">
                  <StatusPill status={c.status} /> <ScorePill score={c._score} />
                  {c.nextFollowUpAt && <span className="pill">Next {fmtDate(c.nextFollowUpAt)}</span>}
                  <span className="pill">{c.step || 0} sent</span>
                </div>
                {c.notes && <p className="muted account-notes">{c.notes}</p>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

export default function Accounts({ store }) {
  const { contacts, activities, settings } = store;
  const [q, setQ] = useState('');
  const [state, setState] = useState('');
  const [sort, setSort] = useState('activity');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(() => new Set());
  const [drawerId, setDrawerId] = useState(null);

  const accounts = useMemo(() => L.buildAccounts(contacts, activities, settings, new Date()), [contacts, activities, settings]);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return accounts
      .filter((a) => !state || (state === 'due' ? a.dueNow : a.state === state))
      .filter((a) => !s || `${a.name} ${a.industry} ${a.contacts.map((c) => `${L.fullName(c)} ${c.title} ${c.notes}`).join(' ')} ${a.research?.summary || ''}`.toLowerCase().includes(s))
      .sort(SORTS[sort][1]);
  }, [accounts, q, state, sort]);
  useEffect(() => { setPage(0); }, [q, state, sort]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const current = Math.min(page, pages - 1);
  const rows = filtered.slice(current * PAGE, current * PAGE + PAGE);
  const totals = {
    talking: accounts.filter((a) => a.state === 'talking').length,
    paused: accounts.filter((a) => a.counts.paused > 0).length,
    due: accounts.filter((a) => a.dueNow).length,
  };
  const toggle = (key) => setOpen((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const drawerContact = drawerId != null ? contacts.find((c) => c.id === drawerId) : null;

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Accounts</h1>
          <p className="muted">{accounts.length} companies · {totals.talking} in conversation · {totals.paused} paused · {totals.due} with a follow-up due</p>
        </div>
      </header>

      <div className="filters three">
        <input type="search" aria-label="Search accounts" placeholder="Search company, person, notes, research" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Account state" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">All accounts</option>
          <option value="due">Follow-up due today</option>
          <option value="talking">In conversation</option>
          <option value="paused">Paused</option>
          <option value="active">In outreach</option>
          <option value="done">Finished</option>
        </select>
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>
          {Object.entries(SORTS).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>

      {accounts.length === 0 ? (
        <div className="empty"><p>No companies yet. <a href="#import">Import a list</a> to get started.</p></div>
      ) : filtered.length === 0 ? (
        <div className="empty"><p>No accounts match these filters.</p></div>
      ) : (
        <ul className="accounts">
          {rows.map((a) => {
            const [label, tone] = STATES[a.state];
            const isOpen = open.has(a.key);
            return (
              <li key={a.key} className={`account${isOpen ? ' open' : ''}`}>
                <button type="button" className="account-row" aria-expanded={isOpen} onClick={() => toggle(a.key)}>
                  <span className="account-name">
                    <strong>{a.name}</strong>
                    <span className="muted">{[a.industry, `${a.contacts.length} contact${a.contacts.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="pills">
                    <span className={`pill ${tone}`}>{label}</span>
                    {a.counts.paused > 0 && a.state !== 'paused' && <span className="pill warn">{a.counts.paused} paused</span>}
                    {a.dueNow && <span className="pill warn">Follow-up due</span>}
                    {a.research && <span className="pill">Researched</span>}
                  </span>
                  <span className="account-stats muted">
                    <span>{a.emailsSent} sent</span>
                    <span>{a.replies} {a.replies === 1 ? 'reply' : 'replies'}</span>
                    {a.meetings > 0 && <span>{a.meetings} meeting{a.meetings === 1 ? '' : 's'}</span>}
                    <span>{a.nextFollowUpAt ? `Next ${fmtDate(a.nextFollowUpAt)}` : 'No follow-up'}</span>
                    <span>{a.lastActivityAt ? `Last ${fmtDateTime(a.lastActivityAt)}` : 'No activity'}</span>
                  </span>
                </button>
                {isOpen && <AccountDetail account={a} store={store} onOpen={setDrawerId} />}
              </li>
            );
          })}
        </ul>
      )}

      {pages > 1 && (
        <div className="pager">
          <button type="button" className="btn" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
          <span>Page {current + 1} of {pages}</span>
          <button type="button" className="btn" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next</button>
        </div>
      )}

      {drawerContact && <ContactDrawer contact={drawerContact} store={store} onClose={() => setDrawerId(null)} />}
    </div>
  );
}
