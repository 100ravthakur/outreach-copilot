// Express API + the built app, in one server.
// Business rules stay in src/lib/logic.js (shared with the browser); this file only stores data.

import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { User, Contact, Activity, Draft, Settings, nextIds, bumpCounter, clientShape } from './models.js';
import { DEFAULT_SETTINGS, addedActivities, normaliseEmail, isValidEmail } from '../src/lib/logic.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Secrets that must never be stored on the server; they stay in each person's browser.
const LOCAL_ONLY = ['aiKey'];
const stripLocalOnly = (s) => { const out = { ...(s || {}) }; for (const k of LOCAL_ONLY) delete out[k]; delete out.key; return out; };

export function createApp({ jwtSecret, allowedEmails = [], distDir = path.join(here, '..', 'dist'), tokenDays = 30 } = {}) {
  if (!jwtSecret || jwtSecret.length < 16) throw new Error('JWT_SECRET must be set (16+ characters).');
  const allowed = allowedEmails.map(normaliseEmail).filter(Boolean);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '25mb' }));
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const sign = (user) => jwt.sign({ sub: String(user._id), email: user.email }, jwtSecret, { expiresIn: `${tokenDays}d` });
  const publicUser = (u) => ({ email: u.email, name: u.name });

  // Simple brute-force guard on login/register: 20 tries per 15 minutes per IP.
  const tries = new Map();
  const limited = (req, res, next) => {
    const key = req.ip || 'x';
    const now = Date.now();
    const rec = tries.get(key) || { n: 0, at: now };
    if (now - rec.at > 15 * 60000) { rec.n = 0; rec.at = now; }
    rec.n++;
    tries.set(key, rec);
    if (rec.n > 20) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
    return next();
  };

  app.get('/api/health', (req, res) => res.json({ ok: true, app: 'outreach-copilot', registration: allowed.length ? 'invite' : 'open' }));

  app.post('/api/auth/register', limited, wrap(async (req, res) => {
    const email = normaliseEmail(req.body?.email);
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim().slice(0, 80);
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (password.length < 8) return res.status(400).json({ error: 'Use a password of at least 8 characters.' });
    if (allowed.length && !allowed.includes(email)) return res.status(403).json({ error: 'This email is not on the invite list. Ask the admin to add it.' });
    if (await User.findOne({ email })) return res.status(409).json({ error: 'An account with this email already exists. Sign in instead.' });
    const user = await User.create({ email, name, passwordHash: await bcrypt.hash(password, 10) });
    await Settings.create({ owner: user._id, data: { ...stripLocalOnly(DEFAULT_SETTINGS), senderName: name } });
    return res.status(201).json({ token: sign(user), user: publicUser(user) });
  }));

  app.post('/api/auth/login', limited, wrap(async (req, res) => {
    const email = normaliseEmail(req.body?.email);
    const user = await User.findOne({ email });
    const okPass = user && await bcrypt.compare(String(req.body?.password || ''), user.passwordHash);
    if (!okPass) return res.status(401).json({ error: 'Wrong email or password.' });
    return res.json({ token: sign(user), user: publicUser(user) });
  }));

  // Everything below needs a signed-in user.
  const auth = wrap(async (req, res, next) => {
    const h = req.get('authorization') || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    let payload;
    try { payload = jwt.verify(token, jwtSecret); } catch { return res.status(401).json({ error: 'Please sign in again.' }); }
    const user = await User.findById(payload.sub);
    if (!user) return res.status(401).json({ error: 'Please sign in again.' });
    req.user = user;
    return next();
  });
  const api = express.Router();
  api.use(auth);

  api.get('/auth/me', (req, res) => res.json({ user: publicUser(req.user) }));

  const settingsOf = async (owner) => {
    const s = await Settings.findOne({ owner }).lean();
    return { ...DEFAULT_SETTINGS, ...(s?.data || {}), key: 'main', aiKey: '' };
  };

  api.get('/data', wrap(async (req, res) => {
    const owner = req.user._id;
    const [settings, contacts, activities, drafts] = await Promise.all([
      settingsOf(owner),
      Contact.find({ owner }).sort({ id: 1 }).lean(),
      Activity.find({ owner }).sort({ id: 1 }).lean(),
      Draft.find({ owner }).lean(),
    ]);
    res.json({ settings, contacts: contacts.map(clientShape), activities: activities.map(clientShape), drafts: drafts.map(clientShape) });
  }));

  api.put('/settings', wrap(async (req, res) => {
    const data = stripLocalOnly(req.body?.settings);
    await Settings.updateOne({ owner: req.user._id }, { $set: { data } }, { upsert: true });
    res.json({ ok: true });
  }));

  api.get('/settings', wrap(async (req, res) => res.json({ settings: await settingsOf(req.user._id) })));
  api.get('/contacts', wrap(async (req, res) => res.json({ contacts: (await Contact.find({ owner: req.user._id }).sort({ id: 1 }).lean()).map(clientShape) })));
  api.get('/activities', wrap(async (req, res) => res.json({ activities: (await Activity.find({ owner: req.user._id }).sort({ id: 1 }).lean()).map(clientShape) })));

  api.get('/contacts/:id', wrap(async (req, res) => {
    const c = await Contact.findOne({ owner: req.user._id, id: Number(req.params.id) }).lean();
    if (!c) return res.status(404).json({ error: 'Contact not found.' });
    return res.json({ contact: clientShape(c) });
  }));

  // Add contacts (import / add one); logs "added" (and "researched") like the browser version.
  api.post('/contacts', wrap(async (req, res) => {
    const owner = req.user._id;
    const list = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
    if (!list.length) return res.json({ ids: [] });
    if (list.length > 5000) return res.status(400).json({ error: 'Import at most 5,000 contacts at a time.' });
    const ids = await nextIds(owner, 'contacts', list.length);
    const docs = list.map((c, i) => { const { id, _id, owner: o, ...rest } = c; return { ...rest, id: ids[i], owner }; }); // eslint-disable-line no-unused-vars
    await Contact.insertMany(docs);
    const acts = docs.flatMap((c) => addedActivities(c, new Date()));
    const actIds = await nextIds(owner, 'activities', acts.length);
    if (acts.length) await Activity.insertMany(acts.map((a, i) => ({ ...a, id: actIds[i], owner })));
    return res.status(201).json({ ids });
  }));

  // Save one contact and the activities a rule produced (the browser's db.commit).
  api.put('/contacts/:id', wrap(async (req, res) => {
    const owner = req.user._id;
    const id = Number(req.params.id);
    const { id: _ignore, _id, owner: o, ...rest } = req.body?.contact || {}; // eslint-disable-line no-unused-vars
    const r = await Contact.replaceOne({ owner, id }, { ...rest, id, owner });
    if (!r.matchedCount) return res.status(404).json({ error: 'Contact not found.' });
    const acts = Array.isArray(req.body?.activities) ? req.body.activities : [];
    const actIds = await nextIds(owner, 'activities', acts.length);
    if (acts.length) await Activity.insertMany(acts.map((a, i) => { const { id: x, _id: y, owner: z, ...ra } = a; return { ...ra, contactId: id, id: actIds[i], owner }; })); // eslint-disable-line no-unused-vars
    return res.json({ ok: true });
  }));

  api.post('/contacts/delete', wrap(async (req, res) => {
    const owner = req.user._id;
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isFinite);
    await Promise.all([
      Contact.deleteMany({ owner, id: { $in: ids } }),
      Activity.deleteMany({ owner, contactId: { $in: ids } }),
      Draft.deleteMany({ owner, key: { $in: ids.flatMap((id) => [`${id}:email`, `${id}:li`]) } }),
    ]);
    res.json({ ok: true });
  }));

  api.put('/drafts/:key', wrap(async (req, res) => {
    const owner = req.user._id;
    const key = String(req.params.key);
    const { _id, owner: o, ...draft } = req.body?.draft || {}; // eslint-disable-line no-unused-vars
    await Draft.replaceOne({ owner, key }, { ...draft, key, owner }, { upsert: true });
    res.json({ ok: true });
  }));

  api.delete('/drafts/:key', wrap(async (req, res) => {
    await Draft.deleteOne({ owner: req.user._id, key: String(req.params.key) });
    res.json({ ok: true });
  }));

  api.get('/backup', wrap(async (req, res) => {
    const owner = req.user._id;
    const [settings, contacts, activities, drafts] = await Promise.all([
      settingsOf(owner), Contact.find({ owner }).lean(), Activity.find({ owner }).lean(), Draft.find({ owner }).lean(),
    ]);
    res.json({
      app: 'outreach-copilot', version: 1, exportedAt: new Date().toISOString(),
      settings, contacts: contacts.map(clientShape), activities: activities.map(clientShape), drafts: drafts.map(clientShape),
    });
  }));

  // Replace everything with a backup (also used to move data from a browser to the server).
  api.post('/restore', wrap(async (req, res) => {
    const owner = req.user._id;
    const data = req.body?.backup;
    if (!data || data.app !== 'outreach-copilot' || !Array.isArray(data.contacts) || !Array.isArray(data.activities)) {
      return res.status(400).json({ error: 'That file is not an Outreach Copilot backup.' });
    }
    const clean = (d) => { const { _id, owner: o, ...rest } = d; return { ...rest, owner }; }; // eslint-disable-line no-unused-vars
    await Promise.all([Contact.deleteMany({ owner }), Activity.deleteMany({ owner }), Draft.deleteMany({ owner })]);
    if (data.contacts.length) await Contact.insertMany(data.contacts.map(clean));
    if (data.activities.length) await Activity.insertMany(data.activities.map(clean));
    if (Array.isArray(data.drafts) && data.drafts.length) await Draft.insertMany(data.drafts.map(clean));
    if (data.settings) await Settings.updateOne({ owner }, { $set: { data: stripLocalOnly({ ...DEFAULT_SETTINGS, ...data.settings }) } }, { upsert: true });
    await bumpCounter(owner, 'contacts', Math.max(0, ...data.contacts.map((c) => Number(c.id) || 0)));
    await bumpCounter(owner, 'activities', Math.max(0, ...data.activities.map((a) => Number(a.id) || 0)));
    return res.json({ contacts: data.contacts.length, activities: data.activities.length });
  }));

  api.delete('/all', wrap(async (req, res) => {
    const owner = req.user._id;
    await Promise.all([Contact.deleteMany({ owner }), Activity.deleteMany({ owner }), Draft.deleteMany({ owner }), Settings.deleteOne({ owner })]);
    await Settings.create({ owner, data: stripLocalOnly(DEFAULT_SETTINGS) });
    res.json({ ok: true });
  }));

  app.use('/api', api);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // The built app (single-page): static files, then index.html for anything else.
  if (fs.existsSync(path.join(distDir, 'index.html'))) {
    app.use(express.static(distDir, { index: false, maxAge: '1h', setHeaders: (res, p) => { if (p.includes(`${path.sep}assets${path.sep}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable'); } }));
    app.get(/.*/, (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(distDir, 'index.html')); });
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'That upload is too large.' });
    console.error(err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  });
  return app;
}
