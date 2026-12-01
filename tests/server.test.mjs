// Server tests against a real MongoDB running in memory. Run with: npm run test:server
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { createApp } from '../server/app.js';
import * as L from '../src/lib/logic.js';

let mongo, server, base;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const app = createApp({ jwtSecret: 'test-secret-1234567890', allowedEmails: ['jay@talentifi.example.com', 'sam@talentifi.example.com'], distDir: '/nonexistent' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  await mongoose.disconnect();
  await mongo.stop();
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
  assert.deepEqual(r.json, { ok: true, app: 'outreach-copilot', registration: 'invite' });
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
  const raw = await mongoose.connection.db.collection('settings').find({}).toArray();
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
