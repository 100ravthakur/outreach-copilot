// Storage on the Outreach Copilot server (Express + MongoDB). Same functions as localdb.js,
// so the rest of the app does not care where data lives. The AI key never leaves this browser.

import { DEFAULT_SETTINGS } from './logic.js';

const TOKEN = 'oc-token';
const USER = 'oc-user';
const AI_KEY = 'oc-ai-key';
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { if (v === null || v === undefined || v === '') localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } },
};

let serverInfo = null;
/** What the server allows (e.g. the Google Client ID for the sign-in button). */
export const info = () => serverInfo || {};

/** Is this page served by the Outreach Copilot server? */
export async function detect() {
  try {
    const res = await fetch('/api/health', { headers: { Accept: 'application/json' } });
    if (!res.ok) return false;
    const j = await res.json();
    if (j?.app !== 'outreach-copilot') return false;
    serverInfo = j;
    return true;
  } catch {
    return false;
  }
}

export function currentUser() {
  if (!ls.get(TOKEN)) return null;
  try { return JSON.parse(ls.get(USER) || 'null'); } catch { return null; }
}

async function authCall(path, body) {
  let res;
  try {
    res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Could not reach the server. Check your internet connection.');
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `Server error ${res.status}`);
  ls.set(TOKEN, j.token);
  ls.set(USER, JSON.stringify(j.user));
  return j.user;
}
export const login = (email, password) => authCall('/api/auth/login', { email, password });
export const register = (email, password, name) => authCall('/api/auth/register', { email, password, name });
/** Sign in, or create the account on an invited email's first visit. */
export const enter = (email, password) => authCall('/api/auth/enter', { email, password });
export const googleLogin = (credential) => authCall('/api/auth/google', { credential });
export function logout() {
  ls.set(TOKEN, null);
  ls.set(USER, null);
  window.dispatchEvent(new Event('oc-signed-out'));
}

async function req(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${ls.get(TOKEN) || ''}` },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Could not reach the server. Check your internet connection.');
  }
  const j = await res.json().catch(() => ({}));
  if (res.status === 401) { logout(); throw new Error(j.error || 'Please sign in again.'); }
  if (!res.ok) { const e = new Error(j.error || `Server error ${res.status}`); e.status = res.status; throw e; }
  return j;
}

const withKey = (s) => ({ ...DEFAULT_SETTINGS, ...(s || {}), key: 'main', aiKey: ls.get(AI_KEY) || '' });

export async function loadAll() {
  const d = await req('GET', '/data');
  return { settings: withKey(d.settings), contacts: d.contacts, activities: d.activities, drafts: new Map(d.drafts.map((x) => [x.key, x])) };
}
export async function getSettings() { return withKey((await req('GET', '/settings')).settings); }
export async function saveSettings(settings) {
  ls.set(AI_KEY, settings?.aiKey || '');
  const { aiKey, ...rest } = settings || {}; // eslint-disable-line no-unused-vars
  await req('PUT', '/settings', { settings: rest });
}

export async function getContact(id) {
  try { return (await req('GET', `/contacts/${id}`)).contact; } catch (e) { if (e.status === 404) return undefined; throw e; }
}
export const allContacts = async () => (await req('GET', '/contacts')).contacts;
export const allActivities = async () => (await req('GET', '/activities')).activities;
export const addContacts = async (list) => (await req('POST', '/contacts', { contacts: list })).ids;
export const commit = (contact, activities = []) => req('PUT', `/contacts/${contact.id}`, { contact, activities });
export const deleteContacts = (ids) => req('POST', '/contacts/delete', { ids });

export const draftKey = (contactId, type = 'email') => `${contactId}:${type}`;
export const putDraft = (draft) => req('PUT', `/drafts/${encodeURIComponent(draft.key)}`, { draft: { ...draft, updatedAt: draft.updatedAt || Date.now() } });
export const deleteDraft = (key) => req('DELETE', `/drafts/${encodeURIComponent(key)}`);

export async function exportBackup() {
  const b = await req('GET', '/backup');
  return { ...b, settings: { ...b.settings, aiKey: '' } };
}
export const restoreBackup = (data) => req('POST', '/restore', { backup: data });
export const deleteAll = () => req('DELETE', '/all');

/** A long-lived key for the browser extension (180 days). */
export const extensionKey = async () => req('POST', '/auth/extension-key');
