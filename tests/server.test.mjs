// Server tests against a real PostgreSQL running in-process (PGlite). Run with: npm run test:server
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { createStore, fromPGlite, fromPool, migrate } from '../server/store.js';
import { createApp } from '../server/app.js';
import * as L from '../src/lib/logic.js';

let pgdb, sql, server, base, socket, pool;
before(async () => {
  pgdb = new PGlite();
  if (process.env.PG_DRIVER === 'pool') {
    // Same tests through node-postgres (the production driver) over a real Postgres wire connection.
    const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
    const pg = (await import('pg')).default;
    socket = new PGLiteSocketServer({ db: pgdb, port: 0, host: '127.0.0.1' });
    await socket.start();
    pool = new pg.Pool({ connectionString: `postgres://postgres@${socket.getServerConn()}/postgres`, max: 1 });
    sql = fromPool(pool);
  } else {
    sql = fromPGlite(pgdb);
  }
  await migrate(sql);
  // Fake Google check: tokens look like "good:<email>:<name>", "unverified:<email>" or anything else (invalid).
  const verifyGoogleToken = async (t) => {
    const [kind, email, name = ''] = String(t).split(':');
    if (kind === 'good') return { email, email_verified: true, name, sub: `g-${email}` };
    if (kind === 'unverified') return { email, email_verified: false, sub: 'x' };
    throw new Error('bad token');
  };
  const app = createApp({ store: createStore(sql), jwtSecret: 'test-secret-1234567890', allowedEmails: ['jay@talentifi.example.com', 'sam@talentifi.example.com', 'gina@talentifi.example.com', 'nina.k@talentifi.example.com'], distDir: '/nonexistent', googleClientId: 'test-client.apps.googleusercontent.com', verifyGoogleToken, maxTries: 200 });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  if (pool) await pool.end();
  if (socket) await socket.stop();
  await pgdb.close();
});

const call = async (method, path, body, token) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const register = async (email, password = 'correct-horse-1', name = 'Jay') => call('POST', '/api/auth/register', { email, password, name });

test('health says this is the Outreach Copilot server', async () => {
  const r = await call('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, app: 'outreach-copilot', registration: 'invite', googleClientId: 'test-client.apps.googleusercontent.com', gmailClientId: 'test-client.apps.googleusercontent.com' });
});

test('sign-up is limited to the invite list, needs a real password, and logs in', async () => {
  assert.equal((await register('stranger@x.example.com')).status, 403);
  assert.equal((await register('jay@talentifi.example.com', 'short')).status, 400);
  const r = await register('JAY@talentifi.example.com');
  assert.equal(r.status, 201);
  assert.ok(r.json.token);
  assert.equal(r.json.user.email, 'jay@talentifi.example.com');
  assert.equal((await register('jay@talentifi.example.com')).status, 409);
  assert.equal((await call('POST', '/api/auth/login', { email: 'jay@talentifi.example.com', password: 'nope-nope-nope' })).status, 401);
  const ok = await call('POST', '/api/auth/login', { email: 'jay@talentifi.example.com', password: 'correct-horse-1' });
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', '/api/auth/me', null, ok.json.token)).json.user.name, 'Jay');
});

test('data needs a valid sign-in', async () => {
  assert.equal((await call('GET', '/api/data')).status, 401);
  assert.equal((await call('GET', '/api/data', null, 'not-a-token')).status, 401);
});

test('import, save with activities, drafts, delete: stored per user', async () => {
  const { json: { token } } = await call('POST', '/api/auth/login', { email: 'jay@talentifi.example.com', password: 'correct-horse-1' });
  const c1 = L.newContact({ firstName: 'Asha', company: 'Acme', email: 'asha@acme.example.com', notes: 'Hiring 10 engineers' });
  const c2 = L.newContact({ firstName: 'Ravi', company: 'Beta', email: 'ravi@beta.example.com' });
  const add = await call('POST', '/api/contacts', { contacts: [c1, c2] }, token);
  assert.equal(add.status, 201);
  assert.deepEqual(add.json.ids, [1, 2]);

  let data = (await call('GET', '/api/data', null, token)).json;
  assert.equal(data.contacts.length, 2);
  assert.equal(data.contacts[0]._id, undefined);
  assert.equal(data.contacts[0].owner, undefined);
  assert.deepEqual(data.activities.map((a) => a.type).sort(), ['added', 'added', 'researched']);

  // A rule result saved through the API, exactly like db.commit in the browser.
  const r = L.applySent(data.contacts[0], { kind: 'first', subject: 'Hello', body: 'x', angle: 'A', cc: '' }, data.settings, new Date(), 0);
  assert.equal((await call('PUT', '/api/contacts/1', { contact: r.contact, activities: r.activities }, token)).status, 200);
  assert.equal((await call('PUT', '/api/contacts/99', { contact: r.contact, activities: [] }, token)).status, 404);
  assert.equal((await call('PUT', '/api/drafts/2:email', { draft: { key: '2:email', contactId: 2, kind: 'first', subject: 'S', body: 'B', approved: true } }, token)).status, 200);

  data = (await call('GET', '/api/data', null, token)).json;
  assert.equal(data.contacts.find((c) => c.id === 1).status, 'in_sequence');
  assert.equal(data.activities.filter((a) => a.type === 'email_sent').length, 1);
  assert.equal(data.drafts[0].approved, true);
  assert.equal((await call('GET', '/api/contacts/1', null, token)).json.contact.step, 1);

  await call('POST', '/api/contacts/delete', { ids: [2] }, token);
  data = (await call('GET', '/api/data', null, token)).json;
  assert.deepEqual(data.contacts.map((c) => c.id), [1]);
  assert.equal(data.drafts.length, 0);
  assert.ok(data.activities.every((a) => a.contactId === 1));

  // New ids never reuse deleted ones.
  assert.deepEqual((await call('POST', '/api/contacts', { contacts: [L.newContact({ firstName: 'New', email: 'n@x.example.com' })] }, token)).json.ids, [3]);
});

test("one user never sees another user's data", async () => {
  const sam = await register('sam@talentifi.example.com', 'another-pass-2', 'Sam');
  const data = (await call('GET', '/api/data', null, sam.json.token)).json;
  assert.equal(data.contacts.length, 0);
  assert.equal(data.settings.senderName, 'Sam');
  assert.equal((await call('GET', '/api/contacts/1', null, sam.json.token)).status, 404);
  assert.equal((await call('PUT', '/api/contacts/1', { contact: { firstName: 'Hack' }, activities: [] }, sam.json.token)).status, 404);
});

test('settings are saved but the AI key never reaches the server', async () => {
  const { json: { token } } = await call('POST', '/api/auth/login', { email: 'jay@talentifi.example.com', password: 'correct-horse-1' });
  await call('PUT', '/api/settings', { settings: { ...L.DEFAULT_SETTINGS, managerEmail: 'boss@talentifi.example.com', aiKey: 'sk-secret' } }, token);
  const s = (await call('GET', '/api/data', null, token)).json.settings;
  assert.equal(s.managerEmail, 'boss@talentifi.example.com');
  assert.equal(s.aiKey, '');
  const raw = (await sql.query('SELECT data FROM settings')).rows;
  assert.ok(raw.length > 0);
  assert.ok(!JSON.stringify(raw).includes('sk-secret'));
});

test('backup and restore round-trip, and ids continue after a restore', async () => {
  const { json: { token } } = await call('POST', '/api/auth/login', { email: 'jay@talentifi.example.com', password: 'correct-horse-1' });
  const backup = (await call('GET', '/api/backup', null, token)).json;
  assert.equal(backup.app, 'outreach-copilot');
  const browserBackup = {
    app: 'outreach-copilot', version: 1,
    settings: { ...L.DEFAULT_SETTINGS, senderName: 'From browser', aiKey: 'sk-should-not-store' },
    contacts: [{ ...L.newContact({ firstName: 'Old', email: 'old@x.example.com' }), id: 40 }],
    activities: [{ id: 70, contactId: 40, type: 'added', at: new Date().toISOString() }],
    drafts: [],
  };
  const r = await call('POST', '/api/restore', { backup: browserBackup }, token);
  assert.deepEqual(r.json, { contacts: 1, activities: 1 });
  const data = (await call('GET', '/api/data', null, token)).json;
  assert.deepEqual(data.contacts.map((c) => c.id), [40]);
  assert.equal(data.settings.senderName, 'From browser');
  assert.equal(data.settings.aiKey, '');
  assert.deepEqual((await call('POST', '/api/contacts', { contacts: [L.newContact({ firstName: 'Next', email: 'next@x.example.com' })] }, token)).json.ids, [41]);
  assert.equal((await call('POST', '/api/restore', { backup: { nope: true } }, token)).status, 400);
  await call('DELETE', '/api/all', null, token);
  assert.equal((await call('GET', '/api/data', null, token)).json.contacts.length, 0);
});

test('unknown API routes still need sign-in', async () => {
  const r = await call('GET', '/api/nope', null, null);
  assert.equal(r.status, 401);
});

test('Sign in with Google: verified, invite-only, creates the account once, links existing accounts', async () => {
  assert.equal((await call('POST', '/api/auth/google', { credential: 'garbage' })).status, 401);
  assert.equal((await call('POST', '/api/auth/google', { credential: 'unverified:gina@talentifi.example.com' })).status, 401);
  assert.equal((await call('POST', '/api/auth/google', { credential: 'good:outsider@gmail.example.com:Out' })).status, 403);
  const first = await call('POST', '/api/auth/google', { credential: 'good:Gina@talentifi.example.com:Gina Rao' });
  assert.equal(first.status, 200);
  assert.equal(first.json.user.email, 'gina@talentifi.example.com');
  const data = (await call('GET', '/api/data', null, first.json.token)).json;
  assert.equal(data.settings.senderName, 'Gina Rao');
  const again = await call('POST', '/api/auth/google', { credential: 'good:gina@talentifi.example.com:Gina Rao' });
  assert.equal(again.status, 200);
  const users = (await sql.query("SELECT count(*)::int AS n FROM users WHERE email = 'gina@talentifi.example.com'")).rows[0].n;
  assert.equal(users, 1);
  // A Google-only account cannot be used with a password.
  const pw = await call('POST', '/api/auth/login', { email: 'gina@talentifi.example.com', password: 'anything-123' });
  assert.equal(pw.status, 401);
  assert.match(pw.json.error, /Google/);
  // An existing email/password account can also use Google with the same address.
  const linked = await call('POST', '/api/auth/google', { credential: 'good:jay@talentifi.example.com:Jay' });
  assert.equal(linked.status, 200);
  assert.equal(linked.json.user.email, 'jay@talentifi.example.com');
});

test('a contact from another account cannot be overwritten, and saves are all-or-nothing', async () => {
  const jay = (await call('POST', '/api/auth/login', { email: 'jay@talentifi.example.com', password: 'correct-horse-1' })).json.token;
  const { json: { ids } } = await call('POST', '/api/contacts', { contacts: [L.newContact({ firstName: 'Tx', email: 'tx@x.example.com' })] }, jay);
  const before = (await call('GET', '/api/activities', null, jay)).json.activities.length;
  // A missing contact id: nothing saved, no stray activities.
  assert.equal((await call('PUT', '/api/contacts/999999', { contact: { firstName: 'Ghost' }, activities: [{ type: 'email_sent' }] }, jay)).status, 404);
  assert.equal((await call('GET', '/api/activities', null, jay)).json.activities.length, before);
  const rows = (await sql.query('SELECT id, data FROM contacts WHERE id = $1', [ids[0]])).rows;
  assert.equal(rows[0].data.id, rows[0].id);
});

test('the browser extension: allowed origin, extension key, match, attach, new contact', async () => {
  const ext = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
  const pre = await fetch(base + '/api/clips/match', { method: 'OPTIONS', headers: { Origin: ext, 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), ext);
  const evil = await fetch(base + '/api/health', { headers: { Origin: 'https://evil.example.com' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);

  const sam = (await call('POST', '/api/auth/login', { email: 'sam@talentifi.example.com', password: 'another-pass-2' })).json.token;
  const key = (await call('POST', '/api/auth/extension-key', null, sam)).json.key;
  assert.ok(key && key !== sam);
  await call('POST', '/api/contacts', { contacts: [
    L.newContact({ firstName: 'Asha', lastName: 'Rao', company: 'Acme Fintech', email: 'asha@acme.co.in', linkedin: 'https://www.linkedin.com/in/asha-rao/' }),
  ] }, key);

  const profile = { url: 'https://www.linkedin.com/in/asha-rao/?trk=1', title: 'Asha Rao | LinkedIn', text: 'Hiring 12 engineers in Pune', kind: 'linkedin-profile', profile: { name: 'Asha Rao', headline: 'CHRO at Acme Fintech' } };
  const m = (await call('POST', '/api/clips/match', { clip: profile }, key)).json;
  assert.equal(m.matches[0].name, 'Asha Rao');
  assert.equal(m.matches[0].strength, 3);
  assert.equal(m.suggestion, null);
  const att = await call('POST', '/api/clips/attach', { contactId: m.matches[0].id, clip: profile }, key);
  assert.equal(att.status, 200);
  const stored = (await call('GET', `/api/contacts/${m.matches[0].id}`, null, key)).json.contact;
  assert.equal(stored.clips[0].text, 'Hiring 12 engineers in Pune');
  assert.ok((await call('GET', '/api/activities', null, key)).json.activities.some((a) => a.type === 'clipped'));

  const other = { url: 'https://www.linkedin.com/in/vikram-b/', title: 'Vikram Bose | LinkedIn', text: 'Raised Series A', kind: 'linkedin-profile', profile: { name: 'Vikram Bose', headline: 'Co-Founder & CEO at Lumen Ridge' } };
  const m2 = (await call('POST', '/api/clips/match', { clip: other }, key)).json;
  assert.equal(m2.matches.length, 0);
  assert.deepEqual([m2.suggestion.firstName, m2.suggestion.company], ['Vikram', 'Lumen Ridge']);
  const added = await call('POST', '/api/clips/new-contact', { clip: other, fields: { email: 'vikram@lumenridge.example.com' } }, key);
  assert.equal(added.status, 201);
  assert.equal(added.json.contact.company, 'Lumen Ridge');
  const again = await call('POST', '/api/clips/new-contact', { clip: other }, key);
  assert.equal(again.json.existing, true);
  assert.equal((await call('GET', '/api/contacts', null, key)).json.contacts.filter((c) => c.firstName === 'Vikram').length, 1);

  // Another user's key cannot attach to this contact.
  const jay = (await call('POST', '/api/auth/login', { email: 'jay@talentifi.example.com', password: 'correct-horse-1' })).json.token;
  assert.equal((await call('POST', '/api/clips/attach', { contactId: m.matches[0].id, clip: profile }, jay)).status, 404);
});

test('one-step sign-in: the first visit of an invited email sets the password, later visits sign in', async () => {
  const enter = (email, password) => call('POST', '/api/auth/enter', { email, password });
  assert.equal((await enter('outsider@gmail.example.com', 'long-enough-1')).status, 403);
  assert.equal((await enter('not-an-email', 'long-enough-1')).status, 400);
  const short = await enter('nina.k@talentifi.example.com', 'short');
  assert.equal(short.status, 400);
  assert.match(short.json.error, /First time here/);
  const first = await enter('Nina.K@talentifi.example.com', 'fixed-login-77');
  assert.equal(first.status, 201);
  assert.equal(first.json.created, true);
  assert.deepEqual(first.json.user, { email: 'nina.k@talentifi.example.com', name: 'Nina K' });
  assert.equal((await call('GET', '/api/settings', null, first.json.token)).status, 200);
  const again = await enter('nina.k@talentifi.example.com', 'fixed-login-77');
  assert.deepEqual([again.status, again.json.created], [200, false]);
  const wrong = await enter('nina.k@talentifi.example.com', 'someone-else-1');
  assert.equal(wrong.status, 401);
  assert.match(wrong.json.error, /Wrong password/);
  // An existing account (made the old way) signs in through the same step.
  assert.equal((await enter('jay@talentifi.example.com', 'correct-horse-1')).status, 200);
});
