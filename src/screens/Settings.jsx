import { useEffect, useRef, useState } from 'react';
import * as L from '../lib/logic.js';
import * as db from '../lib/db.js';
import * as ai from '../lib/ai.js';
import * as actions from '../actions.js';
import * as outlook from '../lib/outlook.js';
import * as gmail from '../lib/gmail.js';
import { ConfirmButton, Field, Icon } from '../components/ui.jsx';

export default function Settings({ store }) {
  const { reload, contacts } = store;
  const [form, setForm] = useState(store.settings);
  const [savedAt, setSavedAt] = useState(0);
  const [test, setTest] = useState(null); // { ok, text } | 'busy'
  const [backupMsg, setBackupMsg] = useState(null);
  const [pendingRestore, setPendingRestore] = useState(null);
  const timer = useRef(null);
  const latest = useRef(form);

  const flush = async () => {
    clearTimeout(timer.current);
    timer.current = null;
    await db.saveSettings(latest.current);
    setSavedAt(Date.now());
    reload();
  };
  // Saves by itself a moment after you stop typing.
  const set = (patch) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setForm(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 400);
  };
  useEffect(() => () => { if (timer.current) { clearTimeout(timer.current); db.saveSettings(latest.current).then(reload); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const provider = ai.providerOf(form);
  const info = ai.PROVIDERS[provider];
  const gaps = L.parseGaps(form.followUpGaps);
  const managerBad = form.managerEmail && !L.isValidEmail(form.managerEmail);

  const [account, setAccount] = useState(null);
  const [olMsg, setOlMsg] = useState(null);
  const [olBusy, setOlBusy] = useState(false);
  useEffect(() => {
    let live = true;
    outlook.currentAccount(form).then((a) => { if (live) setAccount(a); }).catch(() => { if (live) setAccount(null); });
    return () => { live = false; };
  }, [form.outlookClientId, form.outlookTenant]); // eslint-disable-line react-hooks/exhaustive-deps
  const connectOutlook = async () => {
    setOlBusy(true); setOlMsg(null);
    try {
      await flush();
      const a = await outlook.connect(latest.current);
      setAccount(a);
      set({ sendVia: 'outlook' });
      setOlMsg({ ok: true, text: `Connected as ${a.username}.` });
    } catch (e) {
      setOlMsg({ ok: false, text: e?.message || 'Could not connect.' });
    } finally { setOlBusy(false); }
  };
  const disconnectOutlook = async () => {
    try { await outlook.disconnect(latest.current); } catch { /* already signed out */ }
    setAccount(null);
    setOlMsg({ ok: true, text: 'Disconnected from Outlook on this browser.' });
  };

  const via = L.sendVia(form);
  const [gAccount, setGAccount] = useState(null);
  const [gMsg, setGMsg] = useState(null);
  const [gBusy, setGBusy] = useState(false);
  useEffect(() => {
    let live = true;
    gmail.currentAccount(form).then((a) => { if (live) setGAccount(a); }).catch(() => { if (live) setGAccount(null); });
    return () => { live = false; };
  }, [form.gmailClientId]); // eslint-disable-line react-hooks/exhaustive-deps
  const connectGmail = async () => {
    setGBusy(true); setGMsg(null);
    try {
      // Ask Google first, while this is still a button click (pop-ups are allowed), then save.
      const a = await gmail.connect(latest.current);
      setGAccount(a);
      set({ sendVia: 'gmail', mailClient: 'gmail' });
      setGMsg({ ok: true, text: `Connected as ${a.username}. Approved emails will now be sent from this Gmail account.` });
    } catch (e) {
      setGMsg({ ok: false, text: e?.message || 'Could not connect.' });
    } finally { setGBusy(false); }
  };
  const disconnectGmail = async () => {
    try { await gmail.disconnect(latest.current); } catch { /* already signed out */ }
    setGAccount(null);
    setGMsg({ ok: true, text: 'Disconnected from Gmail on this browser.' });
  };

  const [extKey, setExtKey] = useState(null);
  const [extMsg, setExtMsg] = useState(null);
  const makeExtKey = async () => {
    setExtMsg(null);
    try { setExtKey((await db.account.extensionKey()).key); } catch (e) { setExtMsg({ ok: false, text: e?.message || 'Could not create a key.' }); }
  };

  const runTest = async () => {
    setTest('busy');
    try { setTest({ ok: true, text: await ai.testProvider(latest.current) }); }
    catch (e) { setTest({ ok: false, text: e?.message || 'Test failed.' }); }
  };

  const downloadBackup = async () => {
    const data = await db.exportBackup();
    actions.download(`outreach-copilot-backup-${L.dayKey(new Date())}.json`, JSON.stringify(data, null, 2), 'application/json');
    setBackupMsg({ ok: true, text: `Backup downloaded: ${data.contacts.length} contacts, ${data.activities.length} activities. The AI key is not included.` });
  };

  const pickRestore = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data?.app !== 'outreach-copilot' || !Array.isArray(data.contacts)) throw new Error('That file is not an Outreach Copilot backup.');
      setPendingRestore({ name: f.name, data });
      setBackupMsg(null);
    } catch (err) {
      setBackupMsg({ ok: false, text: err instanceof SyntaxError ? 'That file is not valid JSON.' : err.message });
    }
  };

  const doRestore = async () => {
    try {
      const r = await db.restoreBackup(pendingRestore.data);
      const fresh = await db.getSettings();
      latest.current = fresh;
      setForm(fresh);
      setBackupMsg({ ok: true, text: `Restored ${r.contacts} contacts and ${r.activities} activities.` });
    } catch (err) {
      setBackupMsg({ ok: false, text: err.message });
    }
    setPendingRestore(null);
    reload();
  };

  const wipe = async () => {
    clearTimeout(timer.current);
    timer.current = null;
    await db.deleteAll();
    latest.current = { ...L.DEFAULT_SETTINGS };
    setForm(latest.current);
    setBackupMsg({ ok: true, text: 'Everything was deleted from this browser.' });
    reload();
  };

  return (
    <div className="screen">
      <header className="screen-head">
        <div><h1>Settings</h1><p className="muted" role="status">{savedAt ? 'Saved.' : 'Changes save by themselves.'}</p></div>
      </header>

      <section className="card">
        <h2><Icon name="palette" />Appearance</h2>
        <div className="chips" role="radiogroup" aria-label="Theme">
          {[['light', 'Light'], ['dark', 'Dark'], ['system', 'Match my computer']].map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={(form.theme || 'light') === v} className={`chip${(form.theme || 'light') === v ? ' on' : ''}`} onClick={() => set({ theme: v })}>{label}</button>
          ))}
        </div>
      </section>

      <section className="card">
        <h2><Icon name="user" />About you</h2>
        <div className="grid3">
          <Field label="Your name"><input type="text" value={form.senderName} onChange={(e) => set({ senderName: e.target.value })} autoComplete="name" /></Field>
          <Field label="Your title"><input type="text" value={form.senderTitle} onChange={(e) => set({ senderTitle: e.target.value })} /></Field>
          <Field label="Company"><input type="text" value={form.senderCompany} onChange={(e) => set({ senderCompany: e.target.value })} /></Field>
        </div>
        <Field label="Manager's email (CC)" hint="Added as CC on first emails only. Follow-ups and replies get no CC unless you type one.">
          <input type="email" value={form.managerEmail} onChange={(e) => set({ managerEmail: e.target.value })} placeholder="manager@yourcompany.com" />
        </Field>
        {managerBad && <p className="notice warn">That does not look like an email address yet.</p>}
        <Field label="Signature" hint={form.signature.trim() ? 'Added to the end of every draft.' : 'Left empty: your name, title and company are used.'}>
          <textarea rows={4} value={form.signature} onChange={(e) => set({ signature: e.target.value })} placeholder={ai.signatureOf({ ...form, signature: '' }) || 'Your name\nYour title\nCompany'} />
        </Field>
      </section>

      <section className="card">
        <h2><Icon name="calendar" />Sending</h2>
        <div className="grid3">
          <Field label="Follow-up gaps (days)" hint={gaps.length ? `${gaps.length} follow-up${gaps.length === 1 ? '' : 's'}: ${gaps.map((g, i) => `#${i + 1} after ${g} days`).join(', ')}.` : 'No follow-ups will be scheduled.'}>
            <input type="text" value={form.followUpGaps} onChange={(e) => set({ followUpGaps: e.target.value })} placeholder="3, 5, 7" />
          </Field>
          <Field label="Daily send cap" hint="First emails plus follow-ups per day.">
            <input type="number" min="0" max="500" value={form.dailyCap} onChange={(e) => set({ dailyCap: e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0) })} />
          </Field>
          <Field label="Mail app" hint={'Where the "Open in…" button on each email takes you.'}>
            <select value={form.mailClient} onChange={(e) => set({ mailClient: e.target.value })}>
              {Object.entries(L.MAIL_CLIENTS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </Field>
        </div>
        <label className="checkrow">
          <input type="checkbox" checked={form.skipWeekends !== false} onChange={(e) => set({ skipWeekends: e.target.checked })} />
          <span>Skip weekends (a follow-up landing on Saturday or Sunday moves to Monday)</span>
        </label>
        <label className="checkrow">
          <input type="checkbox" checked={form.pauseCompanyOnReply !== false} onChange={(e) => set({ pauseCompanyOnReply: e.target.checked })} />
          <span>When someone replies, pause follow-ups to everyone else at the same company (resume from Accounts or the contact panel)</span>
        </label>
      </section>

      <section className="card">
        <h2><Icon name="target" />Target companies</h2>
        <p className="muted">Used for the score: contacts in best-fit industries score 20 points, good-fit 14, others 4. Comma separated; matched against industry and company name.</p>
        <div className="grid2">
          <Field label="Best-fit industries">
            <textarea rows={3} value={form.icpBest ?? ''} onChange={(e) => set({ icpBest: e.target.value })} />
          </Field>
          <Field label="Good-fit industries">
            <textarea rows={3} value={form.icpGood ?? ''} onChange={(e) => set({ icpGood: e.target.value })} />
          </Field>
        </div>
      </section>

      <section className="card">
        <h2><Icon name="send" />Send in bulk from</h2>
        <p className="muted">Which mailbox "Send approved" uses on Today, and where replies are looked for.</p>
        <div className="chips" role="radiogroup" aria-label="Send in bulk from">
          {[['outlook', 'Outlook (Microsoft 365)'], ['gmail', 'Gmail']].map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={via === v} className={`chip${via === v ? ' on' : ''}`} onClick={() => set({ sendVia: v })}>{label}</button>
          ))}
        </div>
        <div className="grid3">
          <Field label="Email font">
            <input type="text" value={form.emailFont ?? 'Aptos'} onChange={(e) => set({ emailFont: e.target.value })} />
          </Field>
          <Field label="Font size (pt)">
            <input type="number" min="8" max="20" value={form.emailFontSize ?? 11} onChange={(e) => set({ emailFontSize: Number(e.target.value) || 11 })} />
          </Field>
          <Field label="Seconds between sends" hint="Spaces out bulk sends so the mailbox does not throttle them.">
            <input type="number" min="1" max="60" value={form.sendPaceSeconds ?? 3} onChange={(e) => set({ sendPaceSeconds: Math.max(1, Number(e.target.value) || 3) })} />
          </Field>
          <Field label="Check for replies every (minutes)" hint="While the app is open. 0 turns it off.">
            <input type="number" min="0" max="120" value={form.checkRepliesMinutes ?? 10} onChange={(e) => set({ checkRepliesMinutes: Math.max(0, Number(e.target.value) || 0) })} />
          </Field>
        </div>
        <label className="checkrow">
          <input type="checkbox" checked={form.orderByAccount !== false} onChange={(e) => set({ orderByAccount: e.target.checked })} />
          <span>First emails go company by company: finish everyone at one company before starting the next</span>
        </label>
      </section>

      <section className="card">
        <h2><Icon name="mail" />Gmail sending {via === 'gmail' && <span className="pill good">In use</span>}</h2>
        <p className="muted">Send approved emails straight from your Gmail account, keep follow-ups in the same thread, and find replies and bounces automatically. Google asks for permission to send email and to view email.</p>
        <Field label="Google Client ID" hint={gmail.clientIdOf({ gmailClientId: '' }) ? 'Leave empty to use the same one as Sign in with Google.' : 'OAuth client ID (type Web application) from Google Cloud Console.'}>
          <input type="text" value={form.gmailClientId || ''} onChange={(e) => set({ gmailClientId: e.target.value.trim() })} placeholder={gmail.clientIdOf({ gmailClientId: '' }) || '0000000000-xxxxxxxx.apps.googleusercontent.com'} spellCheck="false" />
        </Field>
        <p className="muted">In that Google Cloud project: turn on the <strong>Gmail API</strong>, add <code>{window.location.origin}</code> under Authorized JavaScript origins, and add each Gmail address that will send as a <strong>test user</strong> on the consent screen.</p>
        <div className="actions">
          {gAccount ? (
            <>
              <span className="pill good">Connected: {gAccount.username}</span>
              <button type="button" className="btn" onClick={disconnectGmail}>Disconnect</button>
            </>
          ) : (
            <button type="button" className="btn primary" disabled={gBusy || !gmail.isConfigured(form)} onClick={connectGmail}><Icon name="plug" />{gBusy ? 'Opening Google…' : 'Connect Gmail'}</button>
          )}
        </div>
        {gAccount && <p className="muted">Google keeps a browser sign-in for one hour. After that, the next "Send approved" or "Check for replies" opens a short Google pop-up to renew it.</p>}
        {gMsg && <p className={`notice ${gMsg.ok ? 'good' : 'bad'}`} role="status">{gMsg.text}</p>}
      </section>

      <section className="card">
        <h2><Icon name="mail" />Outlook sending {via === 'outlook' && account && <span className="pill good">In use</span>}</h2>
        <p className="muted">Send approved emails straight from your Outlook (Microsoft 365) account, and find replies automatically. Needs a one-time app registration; see the setup guide.</p>
        <div className="grid2">
          <Field label="Client ID (Application ID)" hint="From the app registration in Microsoft Entra ID.">
            <input type="text" value={form.outlookClientId || ''} onChange={(e) => set({ outlookClientId: e.target.value.trim() })} placeholder="00000000-0000-0000-0000-000000000000" spellCheck="false" />
          </Field>
          <Field label="Tenant" hint={'Your company\'s Directory (tenant) ID, or "organizations".'}>
            <input type="text" value={form.outlookTenant || ''} onChange={(e) => set({ outlookTenant: e.target.value.trim() })} placeholder="organizations" spellCheck="false" />
          </Field>
        </div>
        <p className="muted">Sign-in address to add in the app registration: <code>{outlook.redirectUri()}</code></p>
        <div className="actions">
          {account ? (
            <>
              <span className="pill good">Connected: {account.username}</span>
              <button type="button" className="btn" onClick={disconnectOutlook}>Disconnect</button>
            </>
          ) : (
            <button type="button" className="btn primary" disabled={olBusy || !form.outlookClientId} onClick={connectOutlook}><Icon name="plug" />{olBusy ? 'Opening sign-in…' : 'Connect Outlook'}</button>
          )}
        </div>
        {olMsg && <p className={`notice ${olMsg.ok ? 'good' : 'bad'}`} role="status">{olMsg.text}</p>}
      </section>

      <section className="card">
        <h2><Icon name="pitch" />Company pitch</h2>
        <Field label="What the AI may say about your company" hint="The AI is told to make no other claims about you, and to invent nothing about the prospect.">
          <textarea rows={6} value={form.pitch} onChange={(e) => set({ pitch: e.target.value })} />
        </Field>
        <button type="button" className="btn quiet" onClick={() => set({ pitch: L.DEFAULT_PITCH })} disabled={form.pitch === L.DEFAULT_PITCH}>Reset to the default pitch</button>
      </section>

      <section className="card">
        <h2><Icon name="spark" />AI drafting</h2>
        <div className="grid3">
          <Field label="Provider">
            <select value={provider} onChange={(e) => { setTest(null); set({ aiProvider: e.target.value, aiModel: '', aiKey: '' }); }}>
              {Object.entries(ai.PROVIDERS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
            </select>
          </Field>
          {info.needsKey && (
            <>
              <Field label="API key" hint={<>Stored only in this browser. <a href={info.keyUrl} target="_blank" rel="noopener noreferrer">Get a key</a></>}>
                <input type="password" value={form.aiKey} onChange={(e) => set({ aiKey: e.target.value.trim() })} autoComplete="off" spellCheck="false" />
              </Field>
              <Field label="Model" hint={`Leave empty for ${info.defaultModel}.`}>
                <input type="text" value={form.aiModel} onChange={(e) => set({ aiModel: e.target.value })} placeholder={info.defaultModel} spellCheck="false" />
              </Field>
            </>
          )}
        </div>
        {!info.needsKey && <p className="muted">Built-in templates pick an email by the contact's role. They are free and need no key, but they do not read your research notes and cannot research companies. Add a free Gemini key for both.</p>}
        <p className="muted">
          {ai.canWebResearch(form)
            ? 'AI research: can search the public web for each company, and pull facts out of text you paste from LinkedIn.'
            : provider === 'groq'
              ? 'AI research: Groq can pull facts out of text you paste from LinkedIn, but cannot search the web. Use OpenAI, Gemini or Claude for web search.'
              : 'AI research is off. It needs OpenAI, Google Gemini (free) or Claude to search the web.'}
        </p>
        <div className="actions">
          <button type="button" className="btn" onClick={runTest} disabled={test === 'busy'}>{test === 'busy' ? 'Testing…' : 'Test'}</button>
          {test && test !== 'busy' && <span className={`notice inline-note ${test.ok ? 'good' : 'bad'}`} role="status">{test.text}</span>}
        </div>
      </section>

      {store.mode === 'server' && (
        <section className="card">
          <h2><Icon name="puzzle" />Browser extension</h2>
          <p className="muted">The Outreach Copilot extension clips the page you are looking at (a LinkedIn profile or post, a company website, a careers page, a news article) into the matching contact, or adds the person as a new contact. Paste these two values into the extension once.</p>
          <div className="grid2">
            <Field label="Server address"><input type="text" readOnly value={window.location.origin} onFocus={(e) => e.target.select()} /></Field>
            <Field label="Extension key" hint="Valid for 180 days. Treat it like a password: anyone with it can add to your account.">
              <input type="text" readOnly value={extKey || ''} placeholder="Click Create key" onFocus={(e) => e.target.select()} />
            </Field>
          </div>
          <div className="actions">
            <button type="button" className="btn primary" onClick={makeExtKey}>{extKey ? 'Create a new key' : 'Create key'}</button>
            {extKey && <button type="button" className="btn" onClick={async () => setExtMsg({ ok: true, text: (await actions.copyText(extKey)) ? 'Key copied.' : 'Select the key and copy it.' })}>Copy key</button>}
          </div>
          {extMsg && <p className={`notice ${extMsg.ok ? 'good' : 'bad'}`} role="status">{extMsg.text}</p>}
        </section>
      )}

      <section className="card">
        <h2><Icon name="download" />Backup</h2>
        <p className="muted">{store.mode === 'server' ? `Your data is saved in your account on the server (${db.account.currentUser()?.email || ''}). A backup file is still a good idea once a week.` : 'Your data lives only in this browser on this PC. Download a backup every week, and before clearing browser data.'}</p>
        <div className="actions">
          <button type="button" className="btn" onClick={downloadBackup}>Download backup</button>
          <label className="btn filebtn">Restore from backup<input type="file" accept=".json,application/json" onChange={pickRestore} /></label>
        </div>
        {pendingRestore && (
          <div className="notice warn" role="alertdialog" aria-label="Confirm restore">
            <p>Replace the {contacts.length} contacts here with the {pendingRestore.data.contacts.length} in <strong>{pendingRestore.name}</strong>? What is here now will be lost.</p>
            <div className="actions">
              <button type="button" className="btn danger solid" onClick={doRestore}>Yes, replace everything</button>
              <button type="button" className="btn" onClick={() => setPendingRestore(null)}>Cancel</button>
            </div>
          </div>
        )}
        {backupMsg && <p className={`notice ${backupMsg.ok ? 'good' : 'bad'}`} role="status">{backupMsg.text}</p>}
      </section>

      <section className="card">
        <h2><Icon name="trash" />Delete everything</h2>
        <p className="muted">{store.mode === 'server' ? 'Removes all contacts, history, drafts and settings from your account. This cannot be undone.' : 'Removes all contacts, history, drafts and settings from this browser. This cannot be undone.'}</p>
        <ConfirmButton label="Delete all data" question="Delete all contacts, history and settings?" confirmLabel="Yes, delete everything" onConfirm={wipe} />
      </section>
    </div>
  );
}
