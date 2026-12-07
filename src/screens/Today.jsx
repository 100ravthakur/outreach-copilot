import { useEffect, useMemo, useRef, useState } from 'react';
import * as L from '../lib/logic.js';
import * as db from '../lib/db.js';
import * as ai from '../lib/ai.js';
import * as actions from '../actions.js';
import EmailCard from '../components/EmailCard.jsx';
import LinkedInCard from '../components/LinkedInCard.jsx';
import { OUTCOMES, StatusPill, useFlash, ConfirmButton, Icon, fmtDateTime } from '../components/ui.jsx';

const TABS = [
  ['first', 'First emails', 'first', 'mail'],
  ['followups', 'Follow-ups due', 'followup', 'refresh'],
  ['linkedin', 'LinkedIn', 'linkedin', 'linkedin'],
  ['replies', 'Replies', 'reply', 'reply'],
];

function ReplyLogger({ store }) {
  const { contacts, reload } = store;
  const [q, setQ] = useState('');
  const [flash, setFlash] = useFlash(4000);
  const [error, setError] = useState('');
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    return contacts
      .filter((c) => `${L.fullName(c)} ${c.company} ${c.email}`.toLowerCase().includes(s))
      .slice(0, 6);
  }, [q, contacts]);

  const log = async (c, outcome, label) => {
    setError('');
    const r = await actions.logOutcome(c.id, outcome);
    if (r.ok) { setFlash(`Logged for ${L.fullName(c)}: ${label}. Follow-ups stopped${r.paused ? `; ${r.paused} other${r.paused === 1 ? '' : 's'} at ${c.company} paused` : ''}.`); setQ(''); }
    else setError(r.reason);
    reload();
  };

  return (
    <section className="card logger" aria-label="Log a reply or bounce">
      <label className="field-label" htmlFor="reply-search">Got a reply or bounce in your inbox?</label>
      <input id="reply-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name, company or email to find the contact" autoComplete="off" />
      {flash && <p className="notice good" role="status">{flash}</p>}
      {error && <p className="notice bad" role="alert">{error}</p>}
      {q.trim().length >= 2 && matches.length === 0 && <p className="muted">No contact matches "{q}".</p>}
      {matches.length > 0 && (
        <ul className="logger-list">
          {matches.map((c) => (
            <li key={c.id}>
              <div className="logger-who">
                <strong>{L.fullName(c)}</strong> <StatusPill status={c.status} />
                <div className="muted">{[c.company, c.email].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="actions tight" role="group" aria-label={`Outcome for ${L.fullName(c)}`}>
                {OUTCOMES.map(([key, label]) => (
                  <button key={key} type="button" className="btn small" onClick={() => log(c, key, label)}>{label}</button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function Today({ store }) {
  const { settings, contacts, activities, drafts, queues, reload } = store;
  const [tab, setTab] = useState('first');
  const [batch, setBatch] = useState(null);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const [compact, setCompact] = useState(true);
  const [account, setAccount] = useState(null);
  const [checkMsg, setCheckMsg] = useFlash(6000);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    let live = true;
    actions.mailboxFor(settings).currentAccount(settings).then((a) => { if (live) setAccount(a); }).catch(() => { if (live) setAccount(null); });
    return () => { live = false; };
  }, [settings.outlookClientId, settings.outlookTenant, settings.sendVia, settings.gmailClientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const lists = { first: queues.first, followups: queues.followups, linkedin: queues.linkedin, replies: queues.replies };
  const items = lists[tab];
  const kind = TABS.find(([k]) => k === tab)[2];
  const hasDraft = (c) => {
    if (kind === 'linkedin') return !!drafts.get(db.draftKey(c.id, 'li'))?.note;
    const d = drafts.get(db.draftKey(c.id));
    return !!(d && d.kind === kind && d.body);
  };
  const todo = items.filter((c) => !hasDraft(c));
  const pace = ai.paceMs(settings);

  // Contacts on this tab whose company has no fresh research yet, one per company.
  const toResearch = [];
  if (kind !== 'reply' && ai.canWebResearch(settings)) {
    const seen = new Set();
    for (const c of items) {
      const key = L.normaliseCompany(c.company);
      if (!key || seen.has(key) || L.companyResearchFor(c, contacts, new Date())?.mode === 'web') continue;
      seen.add(key);
      toResearch.push(c);
    }
  }

  const runBatch = async (list, work, verb, doneText, waitMs = pace) => {
    stop.current = false;
    setBatch({ running: true, done: 0, total: list.length, verb, doneText });
    for (let i = 0; i < list.length; i++) {
      if (stop.current) break;
      try {
        await work(list[i]);
      } catch (e) {
        setBatch((b) => ({ ...b, running: false, error: e?.message || `${verb} failed.` }));
        await reload();
        return;
      }
      setBatch((b) => ({ ...b, done: i + 1 }));
      await reload();
      // Pace the calls so free tiers don't rate-limit; stay responsive to Stop.
      for (let waited = 0; waitMs && i < list.length - 1 && waited < waitMs && !stop.current; waited += 200) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    setBatch((b) => ({ ...b, running: false, stopped: stop.current }));
  };

  const draftAll = () => runBatch(todo, (c) => (kind === 'linkedin'
    ? actions.draftLinkedInNote(c, { settings })
    : actions.draftEmail(c, kind, { settings, activities, existing: drafts.get(db.draftKey(c.id)) })), 'Drafting', 'Drafted');
  const researchAll = () => runBatch(toResearch, async (c) => {
    const r = await actions.researchWeb(c.id);
    if (r && r.ok === false) throw new Error(r.reason);
  }, 'Researching', 'Researched');

  const draftOf = (c) => { const d = drafts.get(db.draftKey(c.id)); return d && d.kind === kind ? d : null; };
  const drafted = kind === 'linkedin' ? [] : items.filter((c) => draftOf(c)?.body);
  const approvedList = drafted.filter((c) => draftOf(c)?.approved);
  const notApproved = drafted.filter((c) => !draftOf(c)?.approved);
  const sendPace = Math.max(1, Number(settings.sendPaceSeconds) || 3) * 1000;
  const approveAll = async () => { for (const c of notApproved) await actions.setApproved(c.id, true); reload(); };
  const box = L.MAILBOX_NAMES[L.sendVia(settings)];
  const sendApproved = async () => {
    // Renew the mailbox sign-in first, while this is still a button click (pop-ups are allowed).
    try { await actions.prepareMailbox(); } catch (e) { setBatch({ running: false, done: 0, total: approvedList.length, verb: 'Sending', doneText: 'Sent', error: e?.message || `Could not reach ${box}.` }); return; }
    return sendBatch();
  };
  const sendBatch = () => runBatch(approvedList, async (c) => {
    const once = () => actions.sendViaMailbox(c.id);
    let r;
    try { r = await once(); } catch (e) {
      if (!e?.retryAfter) throw e;
      await new Promise((res) => setTimeout(res, e.retryAfter * 1000));
      r = await once();
    }
    if (r && r.ok === false) throw new Error(`${L.fullName(c)}: ${r.reason}`);
  }, 'Sending', 'Sent', sendPace);
  const checkReplies = async () => {
    setChecking(true);
    try {
      await actions.prepareMailbox();
      const r = await actions.checkMailboxReplies();
      setCheckMsg(r.replies || r.bounces ? `Found ${r.replies} repl${r.replies === 1 ? 'y' : 'ies'} and ${r.bounces} bounce${r.bounces === 1 ? '' : 's'}. Follow-ups stopped${r.paused ? `; ${r.paused} colleague${r.paused === 1 ? '' : 's'} paused` : ''}.` : `No new replies (${r.checked} new messages checked).`);
    } catch (e) {
      setCheckMsg(e?.message || `Could not check ${box}.`);
    } finally {
      setChecking(false);
      reload();
    }
  };

  const capLeft = queues.remaining;
  const dateLabel = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Today</h1>
          <p className="muted">{dateLabel} · {queues.sentToday} of {queues.cap} emails sent today{account && settings.lastReplyCheckAt ? ` · inbox last checked ${fmtDateTime(settings.lastReplyCheckAt)}` : ''}</p>
        </div>
        {account && <button type="button" className="btn" disabled={checking} onClick={checkReplies}><Icon name="refresh" />{checking ? `Checking ${box}…` : `Check ${box} for replies`}</button>}
      </header>
      {checkMsg && <p className="notice good" role="status">{checkMsg}</p>}

      <ReplyLogger store={store} />

      <div className="tabs" role="tablist" aria-label="Today's work">
        {TABS.map(([key, label, tabKind, icon]) => (
          <button key={key} type="button" role="tab" id={`tab-${key}`} data-kind={tabKind} aria-selected={tab === key} className={tab === key ? 'tab active' : 'tab'}
            disabled={batch?.running} onClick={() => { setTab(key); setBatch(null); }}>
            <Icon name={icon} />{label} <span className="count">{lists[key].length}</span>
          </button>
        ))}
      </div>

      <section role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {items.length > 0 && (
          <div className="toolbar">
            {batch?.running ? (
              <>
                <progress value={batch.done} max={batch.total} aria-label={`${batch.verb} progress`} />
                <span>{batch.verb} {Math.min(batch.done + 1, batch.total)} of {batch.total}…</span>
                <button type="button" className="btn" onClick={() => { stop.current = true; }}><Icon name="stop" />Stop</button>
              </>
            ) : (
              <>
                <button type="button" className="btn primary" onClick={draftAll} disabled={todo.length === 0}>
                  <Icon name="spark" />{todo.length ? `Draft all (${todo.length})` : 'All drafted'}
                </button>
                {toResearch.length > 0 && (
                  <button type="button" className="btn" onClick={researchAll} title="Search the web for each company once. Results wait on each card for you to review.">
                    <Icon name="search" />Research companies ({toResearch.length})
                  </button>
                )}
                <span className="muted">
                  {batch?.error ? '' : batch?.stopped ? `Stopped after ${batch.done} of ${batch.total}.` : batch ? `${batch.doneText} ${batch.done}. Review each one before sending.` : (
                    pace ? `Using ${ai.PROVIDERS[ai.providerOf(settings)].label}; waits ${Math.round(pace / 100) / 10}s between drafts to stay inside the free limit.` : 'Drafts are for review. Nothing is sent automatically.'
                  )}
                </span>
              </>
            )}
          </div>
        )}
        {kind !== 'linkedin' && items.length > 0 && !batch?.running && (
          account ? (
            <div className="send-bar">
              <ConfirmButton icon="send" label={`Send approved (${approvedList.length})`} className="btn primary" disabled={!approvedList.length}
                question={`Send ${approvedList.length} email${approvedList.length === 1 ? '' : 's'} from ${account.username} now?`} confirmLabel="Yes, send" confirmClass="btn primary" onConfirm={sendApproved} />
              {notApproved.length > 0 && (
                <ConfirmButton icon="checks" label={`Approve all drafted (${notApproved.length})`} className="btn"
                  question={`Approve ${notApproved.length} drafts? Only do this after reading them.`} confirmLabel="Yes, approve" confirmClass="btn primary" onConfirm={approveAll} />
              )}
              <button type="button" className="btn quiet" onClick={() => setCompact((v) => !v)}><Icon name="list" />{compact ? 'Full cards' : 'Compact list'}</button>
              <span className="muted">Sends from {account.username} through {box}, {sendPace / 1000}s apart, with CC and {settings.emailFont || 'Aptos'} {settings.emailFontSize || 11}pt.</span>
            </div>
          ) : (
            <div className="send-bar">
              <button type="button" className="btn quiet" onClick={() => setCompact((v) => !v)}><Icon name="list" />{compact ? 'Full cards' : 'Compact list'}</button>
              <span className="muted">To send approved emails in bulk, connect Outlook or Gmail in <a href="#settings">Settings</a>. Until then, open each email in your mail app and send it there.</span>
            </div>
          )
        )}
        {batch?.error && <p className="notice bad" role="alert">{batch.error} {batch.doneText} {batch.done} of {batch.total} before stopping.</p>}

        {tab === 'first' && capLeft === 0 && (
          <p className="notice warn">Daily cap of {queues.cap} reached. {queues.firstEligible} more first emails are waiting for tomorrow.</p>
        )}
        {tab === 'first' && capLeft > 0 && queues.firstEligible > items.length && (
          <p className="muted">Showing the best {items.length} of {queues.firstEligible} (daily cap {queues.cap}, {queues.sentToday} sent today).</p>
        )}
        {tab === 'followups' && capLeft === 0 && items.length > 0 && (
          <p className="notice warn">Daily cap of {queues.cap} reached. These follow-ups can go tomorrow.</p>
        )}

        {items.length === 0 && (
          <div className="empty">
            {tab === 'first' && (contacts.length === 0
              ? <p>No contacts yet. <a href="#import">Import a list or load the example contacts</a> to get started.</p>
              : capLeft === 0 ? <p>You are done with first emails for today.</p> : <p>No new contacts with an email address are waiting. <a href="#import">Import more</a>.</p>)}
            {tab === 'followups' && <p>No follow-ups are due today.</p>}
            {tab === 'linkedin' && <p>Nobody needs a LinkedIn request right now. Contacts land here when they have no email, a bounced email, or two unanswered emails.</p>}
            {tab === 'replies' && <p>No open replies. Log one with the search box above when someone answers.</p>}
          </div>
        )}

        <div className="cards">
          {items.map((c) => (kind === 'linkedin'
            ? <LinkedInCard key={c.id} contact={c} store={store} />
            : <EmailCard key={`${c.id}-${kind}`} contact={c} kind={kind} store={store} compact={compact} />))}
        </div>
      </section>
    </div>
  );
}
