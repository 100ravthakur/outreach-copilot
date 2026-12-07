import { useCallback, useEffect, useMemo, useState } from 'react';
import * as db from './lib/db.js';
import * as L from './lib/logic.js';
import * as gmail from './lib/gmail.js';
import { Icon, useNow } from './components/ui.jsx';
import * as actions from './actions.js';
import Today from './screens/Today.jsx';
import Contacts from './screens/Contacts.jsx';
import Accounts from './screens/Accounts.jsx';
import ImportScreen from './screens/Import.jsx';
import Dashboard from './screens/Dashboard.jsx';
import Settings from './screens/Settings.jsx';
import SignIn from './components/SignIn.jsx';

const SECTIONS = [
  ['Overview', [['dashboard', 'Dashboard'], ['today', 'Today']]],
  ['Outreach', [['accounts', 'Accounts'], ['contacts', 'Contacts']]],
  ['Data', [['import', 'Import'], ['settings', 'Settings']]],
];
const ROUTES = SECTIONS.flatMap(([, items]) => items);

const ICONS = {
  dashboard: <><rect x="3" y="3" width="7" height="9" rx="2" /><rect x="14" y="3" width="7" height="5" rx="2" /><rect x="14" y="12" width="7" height="9" rx="2" /><rect x="3" y="16" width="7" height="5" rx="2" /></>,
  today: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M8 3v4M16 3v4M3 10h18M9 15l2 2 4-4" /></>,
  accounts: <><path d="M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 9h5a1 1 0 0 1 1 1v11M3 21h18M8 8h2M8 12h2M8 16h2" /></>,
  contacts: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c1.9.7 3.1 2.4 3.5 5.2" /></>,
  import: <><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></>,
  settings: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>,
};
const NavIcon = ({ name }) => (
  <span className="nav-ico-wrap" aria-hidden="true">
    <svg className="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{ICONS[name]}</svg>
  </span>
);

const routeFromHash = () => {
  const r = window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return ROUTES.some(([k]) => k === r) ? r : 'dashboard';
};

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return (parts.length ? parts.slice(0, 2).map((p) => p[0]).join('') : 'Me').toUpperCase();
}

function TopBar({ route, settings, mode }) {
  const [q, setQ] = useState('');
  const now = useNow();
  const label = ROUTES.find(([k]) => k === route)?.[1] || '';
  const search = (e) => {
    e.preventDefault();
    const term = q.trim();
    window.location.hash = term ? `#contacts?q=${encodeURIComponent(term)}` : '#contacts';
    setQ('');
  };
  return (
    <header className="topbar" key={route}>
      <span className="topbar-title">{label}</span>
      <time className="topbar-clock" dateTime={now.toISOString()} title="Today's date and time on this computer">
        <Icon name="clock" />
        <span>{now.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span>
        <strong>{now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</strong>
      </time>
      <form className="topbar-search" role="search" onSubmit={search}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input type="search" aria-label="Search contacts" placeholder="Search contacts, companies, notes…" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>
      {mode === 'server' && <button type="button" className="btn quiet small" onClick={() => db.account.logout()}>Sign out</button>}
      <div className="me">
        <span className="avatar" aria-hidden="true">{initials(settings.senderName)}</span>
        <span className="me-text">
          <strong>{settings.senderName || 'Set your name'}</strong>
          <span>{settings.senderTitle || 'Settings'}</span>
        </span>
      </div>
    </header>
  );
}

export default function App() {
  const [route, setRoute] = useState(routeFromHash);
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState(null); // 'server' | 'local'
  const [needSignIn, setNeedSignIn] = useState(false);
  const [moveOffer, setMoveOffer] = useState(0);

  const reload = useCallback(async () => {
    try {
      setData(await db.loadAll());
    } catch (e) {
      if (db.storageMode() === 'server' && !db.account.currentUser()) { setNeedSignIn(true); return; }
      setLoadError(e?.message || 'Could not open your data.');
    }
  }, []);

  // Start-up: on the server, sign in first; otherwise use this browser.
  const start = useCallback(async () => {
    const m = await db.initStorage();
    setMode(m);
    if (m === 'server') gmail.setFallbackClientId(db.account.info().gmailClientId || db.account.info().googleClientId);
    if (m === 'server' && !db.account.currentUser()) { setNeedSignIn(true); return; }
    setNeedSignIn(false);
    await reload();
    if (m === 'server') {
      // Offer to move data saved in this browser before the server existed.
      try {
        const [mine, here] = await Promise.all([db.allContacts(), db.localStore.allContacts()]);
        if (!mine.length && here.length && localStorage.getItem('oc-moved') !== '1') setMoveOffer(here.length);
      } catch { /* nothing to move */ }
    }
  }, [reload]);
  useEffect(() => { start(); }, [start]);
  useEffect(() => {
    const out = () => { setData(null); setNeedSignIn(true); };
    window.addEventListener('oc-signed-out', out);
    return () => window.removeEventListener('oc-signed-out', out);
  }, []);
  const moveData = async () => {
    const backup = await db.localStore.exportBackup();
    await db.restoreBackup(backup);
    try { localStorage.setItem('oc-moved', '1'); } catch { /* fine */ }
    setMoveOffer(0);
    await reload();
  };
  // Theme: light unless the user picks Dark or "Match my computer" in Settings.
  const theme = data?.settings?.theme || 'light';
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('oc-theme', theme); } catch { /* private mode: fine */ }
  }, [theme]);

  // While the app is open and a mailbox is connected, look for replies every few minutes.
  const via = L.sendVia(data?.settings);
  const clientId = via === 'gmail' ? 'gmail' : data?.settings?.outlookClientId;
  const minutes = Number(data?.settings?.checkRepliesMinutes) || 0;
  useEffect(() => {
    if (!clientId || minutes <= 0) return undefined;
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const s = await db.getSettings();
        // Gmail's sign-in lasts an hour; when it has run out, wait for the user to press a button rather than open a pop-up.
        if (L.sendVia(s) === 'gmail' && !gmail.hasLiveToken(s)) return;
        if (await actions.mailboxFor(s).currentAccount(s)) { const r = await actions.checkMailboxReplies(); if (r.replies || r.bounces) reload(); }
      } catch { /* shown when checking by hand */ } finally { busy = false; }
    };
    const t = setInterval(tick, minutes * 60000);
    return () => clearInterval(t);
  }, [clientId, minutes, reload]);
  useEffect(() => {
    const onHash = () => { setRoute(routeFromHash()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const queues = useMemo(
    () => (data ? L.buildQueues(data.contacts, data.activities, data.settings, new Date()) : null),
    [data],
  );

  if (needSignIn) return <SignIn onDone={start} />;
  if (loadError) return <div className="boot"><p className="notice bad">{loadError}</p></div>;
  if (!data) return <div className="boot">Opening your data…</div>;

  const store = { ...data, queues, reload, mode };
  const todayCount = queues.first.length + queues.followups.length + queues.linkedin.length + queues.replies.length;

  return (
    <div className="app">
      <nav className="nav" aria-label="Main">
        <div className="brand">Outreach</div>
        <div className="nav-groups">
        {SECTIONS.map(([section, items]) => (
          <div key={section}>
            <div className="nav-section">{section}</div>
            <ul>
              {items.map(([key, label]) => (
                <li key={key}>
                  <a href={`#${key}`} className={route === key ? 'active' : ''} aria-current={route === key ? 'page' : undefined}>
                    <NavIcon name={key} />
                    <span>{label}</span>
                    {key === 'today' && todayCount > 0 && <span className="badge" aria-label={`${todayCount} to do`}>{todayCount}</span>}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
        </div>
        <div className="nav-card">
          <strong>{todayCount ? `${todayCount} to do today` : 'All caught up'}</strong>
          <p>{todayCount ? 'Emails, follow-ups and LinkedIn notes are waiting.' : mode === 'server' ? 'Saved in your account.' : 'Your data stays in this browser.'}</p>
          <a className="btn primary" href="#today">Open Today</a>
        </div>
      </nav>
      <main className="main">
        <TopBar route={route} settings={data.settings} mode={mode} />
        {moveOffer > 0 && (
          <div className="notice good move-offer" role="status">
            <span>This browser still has {moveOffer} contact{moveOffer === 1 ? '' : 's'} from before you had an account. Move them, with their history and settings, into your account?</span>
            <span className="actions tight">
              <button type="button" className="btn primary small" onClick={moveData}>Move my data</button>
              <button type="button" className="btn small" onClick={() => { try { localStorage.setItem('oc-moved', '1'); } catch { /* fine */ } setMoveOffer(0); }}>Not now</button>
            </span>
          </div>
        )}
        <div key={route} className="route">
          {route === 'dashboard' && <Dashboard store={store} />}
          {route === 'today' && <Today store={store} />}
          {route === 'accounts' && <Accounts store={store} />}
          {route === 'contacts' && <Contacts store={store} />}
          {route === 'import' && <ImportScreen store={store} />}
          {route === 'settings' && <Settings store={store} />}
        </div>
      </main>
    </div>
  );
}
