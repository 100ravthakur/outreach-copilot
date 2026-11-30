// Outlook (Microsoft 365) through Microsoft Graph, straight from the browser.
// The only file that talks to Microsoft. No server: the user signs in with their work
// account in a pop-up and the app sends as them. Needs an app registration (Client ID).

import { PublicClientApplication, InteractionRequiredAuthError } from '@azure/msal-browser';

const GRAPH = 'https://graph.microsoft.com/v1.0';
export const SCOPES = ['User.Read', 'Mail.Send', 'Mail.ReadWrite'];

let cached = null; // { key, pca }

export function isConfigured(settings) {
  return !!String(settings?.outlookClientId || '').trim();
}

/** The address to register in Azure for the sign-in pop-up. */
export function redirectUri() {
  return `${window.location.origin}/redirect.html`;
}

async function pcaFor(settings) {
  const clientId = String(settings?.outlookClientId || '').trim();
  const tenant = String(settings?.outlookTenant || '').trim() || 'organizations';
  if (!clientId) throw new Error('Add the Outlook app Client ID in Settings first.');
  const key = `${clientId}|${tenant}`;
  if (cached?.key === key) return cached.pca;
  const pca = new PublicClientApplication({
    auth: { clientId, authority: `https://login.microsoftonline.com/${tenant}`, redirectUri: redirectUri() },
    cache: { cacheLocation: 'localStorage' },
  });
  await pca.initialize();
  cached = { key, pca };
  return pca;
}

function friendlyAuthError(e) {
  const code = e?.errorCode || '';
  if (code === 'user_cancelled') return new Error('Sign-in was cancelled.');
  if (code === 'popup_window_error' || code === 'empty_window_error') return new Error('The sign-in pop-up was blocked. Allow pop-ups for this site and try again.');
  if (/AADSTS65001|consent/i.test(e?.message || '')) return new Error('Your company has to approve this app before it can send mail. Ask IT to grant admin consent (see Settings → Outlook).');
  if (/AADSTS50011/i.test(e?.message || '')) return new Error(`The app registration is missing this sign-in address: ${redirectUri()}`);
  if (/AADSTS700016|AADSTS90002/i.test(e?.message || '')) return new Error('Microsoft does not recognise that Client ID or tenant. Check them in Settings → Outlook.');
  return new Error(`Outlook sign-in failed: ${e?.message || e}`);
}

/** The signed-in Outlook account, or null. */
export async function currentAccount(settings) {
  if (!isConfigured(settings)) return null;
  const pca = await pcaFor(settings);
  const acc = pca.getActiveAccount() || pca.getAllAccounts()[0] || null;
  if (acc && !pca.getActiveAccount()) pca.setActiveAccount(acc);
  return acc ? { username: acc.username, name: acc.name || acc.username } : null;
}

export async function connect(settings) {
  const pca = await pcaFor(settings);
  try {
    const r = await pca.loginPopup({ scopes: SCOPES, prompt: 'select_account', redirectUri: redirectUri() });
    pca.setActiveAccount(r.account);
    return { username: r.account.username, name: r.account.name || r.account.username };
  } catch (e) {
    throw friendlyAuthError(e);
  }
}

export async function disconnect(settings) {
  const pca = await pcaFor(settings);
  const account = pca.getActiveAccount() || pca.getAllAccounts()[0];
  if (account) await pca.clearCache({ account });
  pca.setActiveAccount(null);
}

async function token(settings) {
  const pca = await pcaFor(settings);
  const account = pca.getActiveAccount() || pca.getAllAccounts()[0];
  if (!account) throw new Error('Connect Outlook in Settings first.');
  try {
    return (await pca.acquireTokenSilent({ scopes: SCOPES, account })).accessToken;
  } catch (e) {
    if (!(e instanceof InteractionRequiredAuthError)) throw friendlyAuthError(e);
    try {
      return (await pca.acquireTokenPopup({ scopes: SCOPES, account, redirectUri: redirectUri() })).accessToken;
    } catch (e2) {
      throw friendlyAuthError(e2);
    }
  }
}

async function graph(settings, method, path, body) {
  const t = await token(settings);
  let res;
  try {
    res = await fetch(`${GRAPH}${path}`, {
      method,
      headers: { Authorization: `Bearer ${t}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Could not reach Outlook. Check your internet connection.');
  }
  if (res.status === 202 || res.status === 204) return null;
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const msg = data?.error?.message || '';
    if (res.status === 401) throw new Error('Outlook sign-in expired. Connect Outlook again in Settings.');
    if (res.status === 403) throw new Error('Outlook refused: this account or your company does not allow the app to send or read mail. IT may need to grant consent.');
    if (res.status === 429) {
      const wait = Number(res.headers.get('Retry-After')) || 30;
      const err = new Error(`Outlook is limiting how fast mail can be sent. Wait ${wait} seconds and continue.`);
      err.retryAfter = wait;
      throw err;
    }
    throw new Error(`Outlook error ${res.status}${msg ? `: ${msg}` : ''}`);
  }
  return data;
}

const recipients = (list) => list.map((address) => ({ emailAddress: { address } }));

/**
 * Send one email as the signed-in user. Follow-ups reply inside the original thread when found.
 * Returns { conversationId }.
 */
export async function sendEmail(settings, { to, cc = [], subject, html, conversationId = '' }) {
  if (conversationId) {
    const filter = encodeURIComponent(`conversationId eq '${conversationId.replace(/'/g, "''")}'`);
    const list = await graph(settings, 'GET', `/me/messages?$filter=${filter}&$select=id,sentDateTime,receivedDateTime&$top=50`);
    const latest = (list?.value || []).sort((a, b) => String(b.sentDateTime || b.receivedDateTime).localeCompare(String(a.sentDateTime || a.receivedDateTime)))[0];
    if (latest) {
      const reply = await graph(settings, 'POST', `/me/messages/${latest.id}/createReply`, {});
      await graph(settings, 'PATCH', `/me/messages/${reply.id}`, {
        subject,
        toRecipients: recipients([to]),
        ccRecipients: recipients(cc),
        body: { contentType: 'HTML', content: `${html}<br>${reply.body?.content || ''}` },
      });
      await graph(settings, 'POST', `/me/messages/${reply.id}/send`);
      return { conversationId };
    }
  }
  const draft = await graph(settings, 'POST', '/me/messages', {
    subject,
    body: { contentType: 'HTML', content: html },
    toRecipients: recipients([to]),
    ccRecipients: recipients(cc),
  });
  await graph(settings, 'POST', `/me/messages/${draft.id}/send`);
  return { conversationId: draft.conversationId || '' };
}

/** Messages that arrived in the inbox since a time, newest first. */
export async function inboxSince(settings, sinceIso) {
  const filter = encodeURIComponent(`receivedDateTime ge ${sinceIso}`);
  const data = await graph(settings, 'GET',
    `/me/mailFolders/inbox/messages?$filter=${filter}&$orderby=receivedDateTime desc&$top=100&$select=from,subject,bodyPreview,conversationId,receivedDateTime`);
  return (data?.value || []).map((m) => ({
    from: m.from?.emailAddress?.address || '',
    subject: m.subject || '',
    bodyPreview: m.bodyPreview || '',
    conversationId: m.conversationId || '',
    receivedDateTime: m.receivedDateTime || '',
  }));
}
