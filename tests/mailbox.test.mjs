// Gmail mailbox (src/lib/gmail.js) against a fake Google sign-in and a fake Gmail API.
// Run with: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const SCOPE = 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly';
let google = { scope: SCOPE, asked: [], error: null };
globalThis.window = {
  location: { origin: 'https://app.example.com' },
  google: { accounts: { oauth2: {
    initTokenClient: (cfg) => ({ requestAccessToken: () => {
      google.asked.push({ prompt: cfg.prompt, hint: cfg.login_hint, scope: cfg.scope, clientId: cfg.client_id });
      if (google.error) cfg.error_callback(google.error);
      else cfg.callback({ access_token: `tok${google.asked.length}`, expires_in: 3600, scope: google.scope });
    } }),
    revoke: (_t, done) => done(),
  } } },
};

const gmail = await import('../src/lib/gmail.js');
const L = await import('../src/lib/logic.js');

const settings = { ...L.DEFAULT_SETTINGS, sendVia: 'gmail', gmailClientId: 'cid.apps.googleusercontent.com' };
const res = (obj, status = 200) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => obj });
async function withGmail(routes, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const call = { url: String(url), method: init.method, auth: init.headers?.Authorization, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    for (const [match, reply] of routes) if (call.url.includes(match)) return typeof reply === 'function' ? reply(call) : reply;
    return res({ error: { message: 'no route' } }, 500);
  };
  try { return await fn(calls); } finally { globalThis.fetch = real; }
}
const decodeRaw = (raw) => Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

test('not configured without a client ID; the server ID is the fallback', () => {
  assert.equal(gmail.isConfigured({}), false);
  gmail.setFallbackClientId('server.apps.googleusercontent.com');
  assert.equal(gmail.clientIdOf({}), 'server.apps.googleusercontent.com');
  assert.equal(gmail.clientIdOf(settings), 'cid.apps.googleusercontent.com');
  gmail.setFallbackClientId('');
});

test('connect asks for consent, reads the address and remembers the account', async () => {
  assert.equal(await gmail.currentAccount(settings), null);
  await withGmail([['/profile', res({ emailAddress: 'jay@example.com' })]], async (calls) => {
    const a = await gmail.connect(settings);
    assert.equal(a.username, 'jay@example.com');
    assert.equal(calls[0].auth, 'Bearer tok1');
  });
  assert.deepEqual(google.asked[0], { prompt: 'consent', hint: undefined, scope: SCOPE, clientId: 'cid.apps.googleusercontent.com' });
  assert.equal((await gmail.currentAccount(settings)).username, 'jay@example.com');
  assert.equal(gmail.hasLiveToken(settings), true);
  // A different client ID does not see this sign-in.
  assert.equal(await gmail.currentAccount({ ...settings, gmailClientId: 'other' }), null);
});

test('a first email is sent as one raw message with To, Cc, subject, text and HTML', async () => {
  await withGmail([['/messages/send', res({ id: 'm1', threadId: 'T1' })]], async (calls) => {
    const body = 'Hi Asha,\n\nOne role, one call.';
    const r = await gmail.sendEmail(settings, { to: 'asha@acme.example.com', cc: ['boss@x.example.com'], subject: 'Hiring at Acme', html: L.emailHtml(body, settings), text: body });
    assert.equal(r.conversationId, 'T1');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].body.threadId, undefined);
    const mime = decodeRaw(calls[0].body.raw);
    assert.match(mime, /^To: asha@acme\.example\.com\r\nCc: boss@x\.example\.com\r\nSubject: Hiring at Acme\r\n/);
    assert.ok(!mime.includes('In-Reply-To'));
  });
});

test('a follow-up goes into the same thread with the reply headers', async () => {
  await withGmail([
    ['/threads/T1', res({ id: 'T1', messages: [
      { payload: { headers: [{ name: 'Message-ID', value: '<a@mail.gmail.com>' }] } },
      { payload: { headers: [{ name: 'Message-Id', value: '<b@mail.gmail.com>' }, { name: 'References', value: '<a@mail.gmail.com>' }] } },
    ] })],
    ['/messages/send', res({ id: 'm2', threadId: 'T1' })],
  ], async (calls) => {
    const r = await gmail.sendEmail(settings, { to: 'asha@acme.example.com', subject: 'Re: Hiring at Acme', html: '<p>x</p>', text: 'x', conversationId: 'T1' });
    assert.equal(r.conversationId, 'T1');
    assert.equal(calls[1].body.threadId, 'T1');
    const mime = decodeRaw(calls[1].body.raw);
    assert.match(mime, /In-Reply-To: <b@mail\.gmail\.com>\r\nReferences: <a@mail\.gmail\.com> <b@mail\.gmail\.com>/);
    assert.ok(!/^Cc:/m.test(mime));
  });
});

test('a thread that no longer exists is sent as a new email instead of failing', async () => {
  await withGmail([
    ['/threads/', res({ error: { message: 'Requested entity was not found.' } }, 404)],
    ['/messages/send', res({ id: 'm3', threadId: 'T7' })],
  ], async (calls) => {
    const r = await gmail.sendEmail(settings, { to: 'asha@acme.example.com', subject: 'Re: x', html: '<p>x</p>', conversationId: 'AAMkOutlookId==' });
    assert.equal(r.conversationId, 'T7');
    assert.equal(calls[1].body.threadId, undefined);
  });
});

test('the inbox is read into the shape the reply rules expect', async () => {
  await withGmail([
    ['/messages?', (c) => { assert.match(decodeURIComponent(c.url), /q=in:inbox after:\d+/); return res({ messages: [{ id: 'i1' }, { id: 'i2' }] }); }],
    ['/messages/i1', res({ threadId: 'T1', snippet: 'Sure, Tuesday works', internalDate: String(Date.UTC(2026, 10, 11, 9)), payload: { headers: [{ name: 'From', value: 'Asha Rao <Asha@acme.example.com>' }, { name: 'Subject', value: 'Re: Hiring at Acme' }] } })],
    ['/messages/i2', res({ threadId: 'T9', snippet: 'Address not found ravi@beta.example.com', internalDate: String(Date.UTC(2026, 10, 11, 10)), payload: { headers: [{ name: 'From', value: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>' }, { name: 'Subject', value: 'Delivery Status Notification (Failure)' }] } })],
  ], async () => {
    const list = await gmail.inboxSince(settings, '2026-11-10T00:00:00.000Z');
    assert.deepEqual(list[0], { from: 'Asha@acme.example.com', subject: 'Re: Hiring at Acme', bodyPreview: 'Sure, Tuesday works', conversationId: 'T1', receivedDateTime: '2026-11-11T09:00:00.000Z' });
    const mk = (email, thread) => ({ id: email, email, step: 1, status: 'in_sequence', outlookConversationId: thread, lastSentAt: '2026-11-10T09:00:00.000Z' });
    const contacts = [mk('asha@acme.example.com', 'T1'), mk('ravi@beta.example.com', 'T9')];
    assert.equal(L.classifyInbound(list[0], contacts).type, 'reply');
    assert.deepEqual([L.classifyInbound(list[1], contacts).type, L.classifyInbound(list[1], contacts).contact.email], ['bounce', 'ravi@beta.example.com']);
  });
});

test('plain messages for the usual failures', async () => {
  await withGmail([['/messages/send', res({ error: { message: 'Gmail API has not been used in project 1 before or it is disabled.' } }, 403)]], () =>
    assert.rejects(gmail.sendEmail(settings, { to: 'a@b.example.com', subject: 's', html: 'h' }), /Gmail API is not turned on/));
  await withGmail([['/messages/send', res({ error: { message: 'User-rate limit exceeded.' } }, 429)]], async () => {
    await assert.rejects(gmail.sendEmail(settings, { to: 'a@b.example.com', subject: 's', html: 'h' }), (e) => e.retryAfter === 30 && /limiting/.test(e.message));
  });
  await assert.rejects(gmail.sendEmail(settings, { to: 'nobody', subject: 's', html: 'h' }), /recipient/);
});

test('an expired sign-in is renewed without the consent screen, and a 401 forces a renewal', async () => {
  await withGmail([['/messages/send', res({ error: { message: 'Invalid Credentials' } }, 401)]], () =>
    assert.rejects(gmail.sendEmail(settings, { to: 'a@b.example.com', subject: 's', html: 'h' }), /run out/));
  assert.equal(gmail.hasLiveToken(settings), false);
  assert.equal((await gmail.currentAccount(settings)).expired, true);
  await assert.rejects(gmail.sendEmail(settings, { to: 'a@b.example.com', subject: 's', html: 'h' }), /run out/);
  const before = google.asked.length;
  await gmail.ensureToken(settings);
  assert.deepEqual([google.asked[before].prompt, google.asked[before].hint], ['', 'jay@example.com']);
  assert.equal(gmail.hasLiveToken(settings), true);
  assert.equal(google.asked.length, before + 1);
  await gmail.ensureToken(settings); // still valid: no second pop-up
  assert.equal(google.asked.length, before + 1);
});

test('blocked pop-up, denied permission and partial permission are explained', async () => {
  await gmail.disconnect(settings);
  assert.equal(await gmail.currentAccount(settings), null);
  await assert.rejects(gmail.ensureToken(settings), /Connect Gmail in Settings/);
  google.error = { type: 'popup_failed_to_open' };
  await assert.rejects(gmail.connect(settings), /pop-up was blocked/);
  google.error = { type: 'popup_closed' };
  await assert.rejects(gmail.connect(settings), /cancelled/);
  google.error = null;
  google.scope = 'https://www.googleapis.com/auth/gmail.send';
  await assert.rejects(gmail.connect(settings), /tick both Gmail boxes/);
  assert.equal(await gmail.currentAccount(settings), null);
  google.scope = SCOPE;
});
