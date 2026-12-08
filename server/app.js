// Express API + the built app, in one server.
// Business rules stay in src/lib/logic.js (shared with the browser); storage is in store.js (PostgreSQL).

import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { DEFAULT_SETTINGS, addedActivities, normaliseEmail, isValidEmail, newContact, findDuplicate, matchClip, contactFromProfile, applyClip, linkedinSlug, fullName } from '../src/lib/logic.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Secrets that must never be stored on the server; they stay in each person's browser.
const LOCAL_ONLY = ['aiKey'];
const stripLocalOnly = (s) => { const out = { ...(s || {}) }; for (const k of LOCAL_ONLY) delete out[k]; delete out.key; return out; };
// Fields the browser must not be able to set on stored records.
const clean = (doc) => { const { _id, owner, ...rest } = doc || {}; return rest; }; // eslint-disable-line no-unused-vars

/**
 * store: createStore(...) from store.js.
 * verifyGoogleToken: optional replacement for Google's check (tests).
 */
export function createApp({ store, jwtSecret, allowedEmails = [], distDir = path.join(here, '..', 'dist'), tokenDays = 30, googleClientId = '', gmailClientId = '', verifyGoogleToken, maxTries = 20 } = {}) {
  if (!store) throw new Error('createApp needs a store.');
  if (!jwtSecret || jwtSecret.length < 16) throw new Error('JWT_SECRET must be set (16+ characters).');
  // Checks a Google sign-in token really came from Google, for this app (audience = our Client ID).
  const googleClient = googleClientId ? new OAuth2Client(googleClientId) : null;
  const verifyGoogle = verifyGoogleToken || (async (idToken) => {
    const ticket = await googleClient.verifyIdToken({ idToken, audience: googleClientId });
    return ticket.getPayload();
  });
  const allowed = allowedEmails.map(normaliseEmail).filter(Boolean);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render sits in front; use the real client IP for the login limiter.
  app.use(express.json({ limit: '25mb' }));
  // The Outreach Copilot browser extension calls the API from a chrome-extension:// page with a
  // Bearer key (no cookies), so allow exactly those origins, and only on /api.
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin') || '';
    if (/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
      res.set('Access-Control-Max-Age', '600');
      if (req.method === 'OPTIONS') return res.status(204).end();
    }
    return next();
  });
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const sign = (user) => jwt.sign({ sub: String(user.id), email: user.email }, jwtSecret, { expiresIn: `${tokenDays}d` });
  const publicUser = (u) => ({ email: u.email, name: u.name });
  const freshSettings = (name = '') => ({ ...stripLocalOnly(DEFAULT_SETTINGS), senderName: name });

  // Simple brute-force guard on sign-in: 20 tries per 15 minutes per IP.
  const tries = new Map();
  const limited = (req, res, next) => {
    const key = req.ip || 'x';
    const now = Date.now();
    const rec = tries.get(key) || { n: 0, at: now };
    if (now - rec.at > 15 * 60000) { rec.n = 0; rec.at = now; }
    rec.n++;
    tries.set(key, rec);
    if (rec.n > maxTries) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
    return next();
  };

  app.get('/api/health', (req, res) => res.json({ ok: true, app: 'outreach-copilot', registration: allowed.length ? 'invite' : 'open', googleClientId: googleClientId || '', gmailClientId: gmailClientId || googleClientId || '' }));

  app.post('/api/auth/register', limited, wrap(async (req, res) => {
    const email = normaliseEmail(req.body?.email);
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim().slice(0, 80);
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (password.length < 8) return res.status(400).json({ error: 'Use a password of at least 8 characters.' });
    if (allowed.length && !allowed.includes(email)) return res.status(403).json({ error: 'This email is not on the invite list. Ask the admin to add it.' });
    if (await store.userByEmail(email)) return res.status(409).json({ error: 'An account with this email already exists. Sign in instead.' });
    const user = await store.createUser({ email, name, passwordHash: await bcrypt.hash(password, 10) });
    await store.putSettings(user.id, freshSettings(name));
    return res.status(201).json({ token: sign(user), user: publicUser(user) });
  }));

  app.post('/api/auth/login', limited, wrap(async (req, res) => {
    const email = normaliseEmail(req.body?.email);
    const user = await store.userByEmail(email);
    if (user && !user.passwordHash) return res.status(401).json({ error: 'This account signs in with Google. Use the Google button.' });
    const okPass = user && await bcrypt.compare(String(req.body?.password || ''), user.passwordHash);
    if (!okPass) return res.status(401).json({ error: 'Wrong email or password.' });
    return res.json({ token: sign(user), user: publicUser(user) });
  }));

  // One step for the sign-in screen: sign in, or on the first visit of an invited email create the account
  // with the password just typed.
  app.post('/api/auth/enter', limited, wrap(async (req, res) => {
    const email = normaliseEmail(req.body?.email);
    const password = String(req.body?.password || '');
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    const user = await store.userByEmail(email);
    if (user) {
      if (!user.passwordHash) return res.status(401).json({ error: 'This account signs in with Google. Use the Google button.' });
      if (!(await bcrypt.compare(password, user.passwordHash))) return res.status(401).json({ error: 'Wrong password for this email.' });
      return res.json({ token: sign(user), user: publicUser(user), created: false });
    }
    if (allowed.length && !allowed.includes(email)) return res.status(403).json({ error: 'This email is not on the invite list. Ask the admin to add it.' });
    if (password.length < 8) return res.status(400).json({ error: 'First time here: choose a password of at least 8 characters.' });
    const name = String(req.body?.name || '').trim().slice(0, 80)
      || email.split('@')[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ').slice(0, 80);
    const made = await store.createUser({ email, name, passwordHash: await bcrypt.hash(password, 10) });
    await store.putSettings(made.id, freshSettings(name));
    return res.status(201).json({ token: sign(made), user: publicUser(made), created: true });
  }));

  // Sign in with Google: create the account on first sign-in (if the email is allowed).
  app.post('/api/auth/google', limited, wrap(async (req, res) => {
    if (!googleClientId && !verifyGoogleToken) return res.status(400).json({ error: 'Google sign-in is not set up on this server.' });
    let payload;
    try { payload = await verifyGoogle(String(req.body?.credential || '')); } catch { return res.status(401).json({ error: 'Google sign-in could not be verified. Try again.' }); }
    const email = normaliseEmail(payload?.email);
    if (!email || payload?.email_verified === false) return res.status(401).json({ error: 'Google did not confirm this email address.' });
    if (allowed.length && !allowed.includes(email)) return res.status(403).json({ error: 'This email is not on the invite list. Ask the admin to add it.' });
    let user = await store.userByEmail(email);
    if (!user) {
      user = await store.createUser({ email, name: String(payload.name || '').slice(0, 80), googleId: String(payload.sub || '') });
      await store.putSettings(user.id, freshSettings(user.name));
    } else if (!user.googleId && payload.sub) {
      await store.setGoogleId(user.id, String(payload.sub));
    }
    return res.json({ token: sign(user), user: publicUser(user) });
  }));

  // Everything below needs a signed-in user.
  const auth = wrap(async (req, res, next) => {
    const h = req.get('authorization') || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    let payload;
    try { payload = jwt.verify(token, jwtSecret); } catch { return res.status(401).json({ error: 'Please sign in again.' }); }
    const user = await store.userById(payload.sub);
    if (!user) return res.status(401).json({ error: 'Please sign in again.' });
    req.user = user;
    return next();
  });
  const api = express.Router();
  api.use(auth);

  api.get('/auth/me', (req, res) => res.json({ user: publicUser(req.user) }));

  // A longer-lived key to paste into the browser extension (works with Google-only accounts too).
  api.post('/auth/extension-key', (req, res) => {
    const key = jwt.sign({ sub: String(req.user.id), email: req.user.email, kind: 'extension' }, jwtSecret, { expiresIn: '180d' });
    res.json({ key, expiresInDays: 180, user: publicUser(req.user) });
  });

  /* ----- clipped pages from the browser extension ----- */
  const clipIn = (b) => ({ url: String(b?.url || '').slice(0, 1000), title: String(b?.title || '').slice(0, 300), text: String(b?.text || ''), kind: b?.kind, profile: b?.profile || null });
  const brief = (c) => ({ id: c.id, name: fullName(c), title: c.title || '', company: c.company || '', status: c.status });

  // Which contacts is this page about? On a LinkedIn profile with no exact match, suggest a new contact.
  api.post('/clips/match', wrap(async (req, res) => {
    const clip = clipIn(req.body?.clip);
    if (!/^https?:\/\//i.test(clip.url)) return res.status(400).json({ error: 'That page has no web address.' });
    const matches = matchClip(clip, await store.listContacts(req.user.id)).slice(0, 8).map((m) => ({ ...brief(m.contact), reason: m.reason, strength: m.strength }));
    const isProfile = clip.kind === 'linkedin-profile' && !!linkedinSlug(clip.url);
    const suggestion = isProfile && !matches.some((m) => m.strength === 3) ? contactFromProfile(clip) : null;
    res.json({ matches, suggestion });
  }));

  // Keep the page on a contact, for the app to turn into research.
  api.post('/clips/attach', wrap(async (req, res) => {
    const owner = req.user.id;
    const id = Number(req.body?.contactId) || 0;
    const contact = await store.getContact(owner, id);
    if (!contact) return res.status(404).json({ error: 'Contact not found.' });
    const r = applyClip(contact, clipIn(req.body?.clip));
    await store.saveContact(owner, id, r.contact, r.activities);
    res.json({ ok: true, contact: brief(r.contact), clips: r.contact.clips.length });
  }));

  // Add the person on this LinkedIn profile as a new contact (or use the existing one), then keep the page.
  api.post('/clips/new-contact', wrap(async (req, res) => {
    const owner = req.user.id;
    const clip = clipIn(req.body?.clip);
    const f = { ...contactFromProfile(clip), ...(req.body?.fields || {}) };
    const fresh = newContact({ ...f, campaign: String(req.body?.fields?.campaign || 'LinkedIn clips') });
    if (!fresh.firstName && !fresh.lastName) return res.status(400).json({ error: 'Could not read a name on this page. Add the contact in the app instead.' });
    if (fresh.email && !isValidEmail(fresh.email)) return res.status(400).json({ error: 'That email address does not look right.' });
    const dup = findDuplicate(fresh, await store.listContacts(owner));
    let id = dup?.id;
    if (!id) [id] = await store.addContacts(owner, [fresh], (docs) => docs.flatMap((c) => addedActivities(c, new Date())));
    const contact = await store.getContact(owner, id);
    const r = applyClip(contact, clip);
    await store.saveContact(owner, id, r.contact, r.activities);
    res.status(dup ? 200 : 201).json({ ok: true, existing: !!dup, contact: brief(r.contact) });
  }));

  const settingsOf = async (owner) => ({ ...DEFAULT_SETTINGS, ...((await store.getSettings(owner)) || {}), key: 'main', aiKey: '' });

  api.get('/data', wrap(async (req, res) => {
    const owner = req.user.id;
    const [settings, contacts, activities, drafts] = await Promise.all([
      settingsOf(owner), store.listContacts(owner), store.listActivities(owner), store.listDrafts(owner),
    ]);
    res.json({ settings, contacts, activities, drafts });
  }));

  api.get('/settings', wrap(async (req, res) => res.json({ settings: await settingsOf(req.user.id) })));
  api.put('/settings', wrap(async (req, res) => {
    await store.putSettings(req.user.id, stripLocalOnly(req.body?.settings));
    res.json({ ok: true });
  }));

  api.get('/contacts', wrap(async (req, res) => res.json({ contacts: await store.listContacts(req.user.id) })));
  api.get('/activities', wrap(async (req, res) => res.json({ activities: await store.listActivities(req.user.id) })));
  api.get('/contacts/:id', wrap(async (req, res) => {
    const c = await store.getContact(req.user.id, Number(req.params.id) || 0);
    if (!c) return res.status(404).json({ error: 'Contact not found.' });
    return res.json({ contact: c });
  }));

  // Add contacts (import / add one); logs "added" (and "researched") like the browser version.
  api.post('/contacts', wrap(async (req, res) => {
    const list = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
    if (!list.length) return res.json({ ids: [] });
    if (list.length > 5000) return res.status(400).json({ error: 'Import at most 5,000 contacts at a time.' });
    const ids = await store.addContacts(req.user.id, list.map((c) => { const { id, ...rest } = clean(c); return rest; }), // eslint-disable-line no-unused-vars
      (docs) => docs.flatMap((c) => addedActivities(c, new Date())));
    return res.status(201).json({ ids });
  }));

  // Save one contact and the activities a rule produced (the browser's db.commit).
  api.put('/contacts/:id', wrap(async (req, res) => {
    const id = Number(req.params.id) || 0;
    const acts = (Array.isArray(req.body?.activities) ? req.body.activities : []).map((a) => { const { id: x, ...rest } = clean(a); return rest; }); // eslint-disable-line no-unused-vars
    const ok = await store.saveContact(req.user.id, id, clean(req.body?.contact), acts);
    if (!ok) return res.status(404).json({ error: 'Contact not found.' });
    return res.json({ ok: true });
  }));

  api.post('/contacts/delete', wrap(async (req, res) => {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger);
    await store.deleteContacts(req.user.id, ids);
    res.json({ ok: true });
  }));

  api.put('/drafts/:key', wrap(async (req, res) => {
    await store.putDraft(req.user.id, String(req.params.key), clean(req.body?.draft));
    res.json({ ok: true });
  }));
  api.delete('/drafts/:key', wrap(async (req, res) => {
    await store.deleteDraft(req.user.id, String(req.params.key));
    res.json({ ok: true });
  }));

  api.get('/backup', wrap(async (req, res) => {
    const owner = req.user.id;
    const [settings, contacts, activities, drafts] = await Promise.all([
      settingsOf(owner), store.listContacts(owner), store.listActivities(owner), store.listDrafts(owner),
    ]);
    res.json({ app: 'outreach-copilot', version: 1, exportedAt: new Date().toISOString(), settings, contacts, activities, drafts });
  }));

  // Replace everything with a backup (also used to move data from a browser to the server).
  api.post('/restore', wrap(async (req, res) => {
    const data = req.body?.backup;
    if (!data || data.app !== 'outreach-copilot' || !Array.isArray(data.contacts) || !Array.isArray(data.activities)) {
      return res.status(400).json({ error: 'That file is not an Outreach Copilot backup.' });
    }
    const valid = (x) => Number.isInteger(Number(x?.id));
    await store.replaceAll(req.user.id, {
      contacts: data.contacts.filter(valid).map(clean),
      activities: data.activities.filter(valid).map(clean),
      drafts: (Array.isArray(data.drafts) ? data.drafts : []).filter((d) => d?.key).map(clean),
      settings: data.settings ? stripLocalOnly({ ...DEFAULT_SETTINGS, ...data.settings }) : null,
    });
    return res.json({ contacts: data.contacts.length, activities: data.activities.length });
  }));

  api.delete('/all', wrap(async (req, res) => {
    await store.wipe(req.user.id, freshSettings(req.user.name));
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
