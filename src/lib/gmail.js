// Gmail through the Gmail API, straight from the browser.
// The only file that talks to Gmail. The user signs in with Google in a pop-up and the app
// sends as them. Needs a Google OAuth client ID (the same one "Sign in with Google" uses)
// with the Gmail API turned on in that Google Cloud project.
// Same shape as outlook.js: connect, disconnect, currentAccount, sendEmail, inboxSince.

import { mimeMessage, base64Url } from './logic.js';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
export const SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.readonly'];
const STORE = 'oc-gmail'; // { clientId, email, token, expiresAt }

let fallbackClientId = '';
/** The server's Google client ID, used when Settings has none. */
export function setFallbackClientId(id) { fallbackClientId = String(id || '').trim(); }

export function clientIdOf(settings) {
  return String(settings?.gmailClientId || '').trim() || fallbackClientId;
}
export function isConfigured(settings) {
  return !!clientIdOf(settings);
}

const read = () => { try { return JSON.parse(localStorage.getItem(STORE) || 'null'); } catch { return null; } };
const write = (v) => { try { if (v) localStorage.setItem(STORE, JSON.stringify(v)); else localStorage.removeItem(STORE); } catch { /* private mode */ } };
const saved = (settings) => { const s = read(); return s && s.clientId === clientIdOf(settings) ? s : null; };
const live = (s) => !!(s?.token && s.expiresAt - Date.now() > 60000);

function loadGoogle() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let tag = document.getElementById('gsi-client');
    if (!tag) {
      tag = document.createElement('script');
      tag.id = 'gsi-client';
      tag.src = 'https://accounts.google.com/gsi/client';
      tag.async = true;
      document.head.appendChild(tag);
    }
    const done = () => (window.google?.accounts?.oauth2 ? resolve() : reject(new Error('Could not load Google sign-in. Check your connection.')));
    tag.addEventListener('load', done);
    tag.addEventListener('error', () => reject(new Error('Could not load Google sign-in. Check your connection.')));
    // The tag may have finished loading before we listened.
    setTimeout(() => { if (window.google?.accounts?.oauth2) resolve(); }, 1500);
  });
}

function friendlyAuthError(e) {
  const code = e?.type || e?.error || '';
  const text = `${code} ${e?.error_description || e?.message || ''}`;
  if (code === 'popup_closed') return new Error('Sign-in was cancelled.');
  if (code === 'popup_failed_to_open') return new Error('The Google sign-in pop-up was blocked. Allow pop-ups for this site and try again.');
  if (/access_denied/.test(text)) return new Error('Google did not give permission. On the Google screen tick both Gmail boxes (send email, view email), and make sure this Google account is added as a test user in the Google Cloud project.');
  if (/invalid_client|origin/i.test(text)) return new Error(`Google does not accept this site for that Client ID. Add ${window.location.origin} under Authorized JavaScript origins.`);
  return new Error(`Google sign-in failed: ${e?.error_description || e?.message || code || 'unknown error'}`);
}

/** Ask Google for an access token in a pop-up. prompt '' reuses an earlier permission without asking again. */
async function requestToken(settings, { prompt = '', hint = '' } = {}) {
  const clientId = clientIdOf(settings);
  if (!clientId) throw new Error('Add the Google Client ID in Settings first.');
  await loadGoogle();
  const resp = await new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPES.join(' '),
      prompt,
      login_hint: hint || undefined,
      callback: (r) => (r?.access_token ? resolve(r) : reject(friendlyAuthError(r))),
      error_callback: (e) => reject(friendlyAuthError(e)),
    });
    client.requestAccessToken();
  });
  const granted = String(resp.scope || '');
  if (!SCOPES.every((s) => granted.includes(s))) {
    throw new Error('Google gave only part of the permission. Connect again and tick both Gmail boxes (send email, view email).');
  }
  return { token: resp.access_token, expiresAt: Date.now() + (Number(resp.expires_in) || 3600) * 1000 };
}

/** The connected Gmail account, or null. It stays listed after the hourly sign-in runs out. */
export async function currentAccount(settings) {
  const s = saved(settings);
  return s?.email ? { username: s.email, name: s.email, expired: !live(s) } : null;
}

/** True when mail can be sent or read right now without showing a Google pop-up. */
export function hasLiveToken(settings) {
  return live(saved(settings));
}

export async function connect(settings) {
  const t = await requestToken(settings, { prompt: 'consent' });
  const clientId = clientIdOf(settings);
  write({ clientId, email: '', ...t });
  const profile = await gmail(settings, 'GET', '/profile');
  const email = profile?.emailAddress || '';
  write({ clientId, email, ...t });
  return { username: email, name: email };
}

export async function disconnect(settings) {
  const s = saved(settings);
  write(null);
  if (s?.token && window.google?.accounts?.oauth2) {
    await new Promise((resolve) => { window.google.accounts.oauth2.revoke(s.token, resolve); setTimeout(resolve, 2000); });
  }
}

/**
 * Make sure a working sign-in exists; call this straight from a button click.
 * Google sign-ins from the browser last one hour, and renewing one opens a short pop-up.
 */
export async function ensureToken(settings) {
  const s = saved(settings);
  if (!s?.email) throw new Error('Connect Gmail in Settings first.');
  if (live(s)) return s.token;
  const t = await requestToken(settings, { prompt: '', hint: s.email });
  write({ ...s, ...t });
  return t.token;
}

async function gmail(settings, method, path, body) {
  const s = saved(settings);
  if (!live(s)) throw new Error('The Gmail sign-in has run out (Google allows one hour at a time). Press the button again to renew it.');
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${s.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Could not reach Gmail. Check your internet connection.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const msg = data?.error?.message || '';
    if (res.status === 401) { write({ ...s, token: '', expiresAt: 0 }); throw new Error('The Gmail sign-in has run out. Press the button again to renew it.'); }
    if (res.status === 403 && /has not been used|is disabled|accessNotConfigured/i.test(msg)) throw new Error('The Gmail API is not turned on for this Google Cloud project. Turn it on (APIs & Services → Library → Gmail API → Enable), wait a minute and try again.');
    if (res.status === 403 && /insufficient/i.test(msg)) throw new Error('Gmail permission is missing. Disconnect and connect Gmail again, ticking both Gmail boxes.');
    if (res.status === 429 || (res.status === 403 && /rate|quota|limit/i.test(msg))) {
      const wait = Number(res.headers.get('Retry-After')) || 30;
      const err = new Error(`Gmail is limiting how fast mail can be sent. Wait ${wait} seconds and continue.`);
      err.retryAfter = wait;
      throw err;
    }
    const err = new Error(`Gmail error ${res.status}${msg ? `: ${msg}` : ''}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const header = (msg, name) => (msg?.payload?.headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
const addressOf = (from) => (String(from).match(/<([^>]+)>/)?.[1] || String(from)).trim();

/**
 * Send one email as the signed-in user. Follow-ups go inside the original thread when it is found.
 * Returns { conversationId } (Gmail's thread id).
 */
export async function sendEmail(settings, { to, cc = [], subject, html, text = '', conversationId = '' }) {
  let threadId = '';
  let inReplyTo = '';
  let references = '';
  if (conversationId) {
    try {
      const thread = await gmail(settings, 'GET', `/threads/${encodeURIComponent(conversationId)}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References`);
      const last = (thread?.messages || []).slice(-1)[0];
      const id = header(last, 'Message-ID');
      if (id) {
        threadId = thread.id;
        inReplyTo = id;
        references = `${header(last, 'References')} ${id}`.trim();
      }
    } catch (e) {
      // The thread is gone (deleted, or first sent from another mailbox): send as a new email instead.
      if (e?.status !== 404 && e?.status !== 400) throw e;
    }
  }
  const raw = base64Url(mimeMessage({ to, cc, subject, text, html, inReplyTo, references }));
  const sent = await gmail(settings, 'POST', '/messages/send', threadId ? { raw, threadId } : { raw });
  return { conversationId: sent?.threadId || threadId || '' };
}

/** Messages that arrived in the inbox since a time, newest first (at most 60 per check). */
export async function inboxSince(settings, sinceIso) {
  const after = Math.floor(new Date(sinceIso).getTime() / 1000) || 0;
  const list = await gmail(settings, 'GET', `/messages?maxResults=60&q=${encodeURIComponent(`in:inbox after:${after}`)}`);
  const ids = (list?.messages || []).map((m) => m.id);
  const out = [];
  // Ten at a time: quick, and well inside Gmail's per-second limit.
  for (let i = 0; i < ids.length; i += 10) {
    const batch = await Promise.all(ids.slice(i, i + 10).map((id) =>
      gmail(settings, 'GET', `/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`)));
    for (const d of batch) {
      out.push({
        from: addressOf(header(d, 'From')),
        subject: header(d, 'Subject'),
        bodyPreview: d?.snippet || '',
        conversationId: d?.threadId || '',
        receivedDateTime: d?.internalDate ? new Date(Number(d.internalDate)).toISOString() : '',
      });
    }
  }
  return out;
}
