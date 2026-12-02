// Outreach Copilot Clipper: clip the page you are looking at into your Outreach Copilot account.
// It only reads the current tab when you open the popup (activeTab), never in the background.

/* ---------- environment: real extension, or the local preview page ---------- */

const inExtension = !!(globalThis.chrome && chrome.storage && chrome.scripting);

const env = inExtension ? {
  async load() { return chrome.storage.local.get(['server', 'key', 'user']); },
  async save(v) { await chrome.storage.local.set(v); },
  async clear() { await chrome.storage.local.remove(['key', 'user']); },
  async capture() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:/i.test(tab.url || '')) throw new Error('Open a normal web page (http or https) to clip it.');
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: capturePage });
    if (!res?.result) throw new Error('Could not read this page.');
    return res.result;
  },
  open(url) { chrome.tabs.create({ url }); },
} : {
  // Preview outside Chrome (for testing the popup in a normal tab): same storage idea, sample page.
  async load() { try { return JSON.parse(localStorage.getItem('oc-ext') || '{}'); } catch { return {}; } },
  async save(v) { const cur = await this.load(); localStorage.setItem('oc-ext', JSON.stringify({ ...cur, ...v })); },
  async clear() { const cur = await this.load(); delete cur.key; delete cur.user; localStorage.setItem('oc-ext', JSON.stringify(cur)); },
  async capture() { return window.__OC_SAMPLE_PAGE || capturePage(); },
  open(url) { window.open(url, '_blank', 'noopener'); },
};

/**
 * Runs inside the page being clipped. Takes the selected text if there is any, else the main text.
 * On a LinkedIn profile it also reads the name and headline shown at the top.
 */
function capturePage() {
  const url = location.href.split('#')[0];
  const host = location.hostname.toLowerCase();
  const isLinkedIn = host === 'linkedin.com' || host.endsWith('.linkedin.com');
  const kind = isLinkedIn && /^\/in\//.test(location.pathname) ? 'linkedin-profile'
    : isLinkedIn && /^\/(posts|feed\/update|pulse)\//.test(location.pathname) ? 'linkedin-post' : 'web';
  const pick = (sels) => { for (const s of sels) { const el = document.querySelector(s); const t = el && el.innerText && el.innerText.trim(); if (t) return t; } return ''; };
  let profile = null;
  if (kind === 'linkedin-profile') {
    const name = pick(['main h1', 'h1']);
    const headline = pick(['main .text-body-medium.break-words', 'main [data-generated-suggestion-target]', 'main .pv-text-details__left-panel .text-body-medium', 'main section .text-body-medium'])
      || (document.querySelector('meta[name="description"]')?.content || '').slice(0, 200);
    profile = { name, headline };
  }
  const selection = String(window.getSelection ? window.getSelection() : '').trim();
  const root = document.querySelector('main') || document.querySelector('article') || document.body;
  const text = (selection || root.innerText || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 15000);
  return { url, title: document.title, text, kind, profile, selection: !!selection };
}

/* ---------- tiny helpers ---------- */

const $ = (id) => document.getElementById(id);
const show = (id) => { for (const s of ['setup', 'clip', 'done']) $(s).hidden = s !== id; $('open-settings').hidden = id === 'setup'; };
const say = (el, text, tone = '') => { el.textContent = text || ''; el.className = `msg ${tone}`; };
const KIND = { 'linkedin-profile': 'LinkedIn profile', 'linkedin-post': 'LinkedIn post', web: 'Web page' };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

let cfg = {};
let page = null;

async function api(path, body) {
  let res;
  try {
    res = await fetch(`${cfg.server.replace(/\/+$/, '')}/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${cfg.key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Could not reach the server. If it was asleep, wait a minute and try again.');
  }
  const j = await res.json().catch(() => ({}));
  if (res.status === 401) { await env.clear(); throw Object.assign(new Error('The extension key is no longer valid. Create a new one in the app.'), { signedOut: true }); }
  if (!res.ok) throw new Error(j.error || `Server error ${res.status}`);
  return j;
}

/* ---------- setup ---------- */

function startSetup(fromSettings = false) {
  $('server').value = cfg.server || '';
  $('key').value = '';
  $('cancel-setup').hidden = !fromSettings || !cfg.key;
  say($('setup-msg'), '');
  show('setup');
}

$('save').addEventListener('click', async () => {
  const server = $('server').value.trim().replace(/\/+$/, '');
  const key = $('key').value.trim();
  if (!/^https?:\/\/[^/]+$/i.test(server)) return say($('setup-msg'), 'Enter the server address, like https://your-app.onrender.com', 'bad');
  if (key.length < 20) return say($('setup-msg'), 'Paste the extension key from the app.', 'bad');
  say($('setup-msg'), 'Checking…');
  cfg = { ...cfg, server, key };
  try {
    const { user } = await api('/auth/me');
    cfg.user = user;
    await env.save({ server, key, user });
    await startClip();
  } catch (e) {
    say($('setup-msg'), e.signedOut ? 'That key was not accepted. In the app, click Create key and paste the new key here.' : e.message, 'bad');
  }
});
$('cancel-setup').addEventListener('click', () => startClip());
$('open-settings').addEventListener('click', () => startSetup(true));

/* ---------- clip ---------- */

function contactRow(c, label, reason) {
  const li = document.createElement('li');
  const who = document.createElement('div');
  who.className = 'who';
  const name = document.createElement('strong');
  name.textContent = c.name;
  const meta = document.createElement('span');
  meta.className = 'muted small';
  meta.textContent = [c.title, c.company].filter(Boolean).join(' · ');
  who.append(name, meta);
  if (reason) { const why = document.createElement('span'); why.className = 'why'; why.textContent = reason; who.append(why); }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'primary';
  btn.textContent = label;
  btn.addEventListener('click', () => attach(c, btn));
  li.append(who, btn);
  return li;
}

async function attach(c, btn) {
  btn.disabled = true;
  try {
    await api('/clips/attach', { contactId: c.id, clip: page });
    finish('Clipped', `Saved to ${c.name}${c.company ? ` at ${c.company}` : ''}.`);
  } catch (e) {
    btn.disabled = false;
    handle(e);
  }
}

function handle(e) {
  if (e.signedOut) return startSetup();
  say($('msg'), e.message, 'bad');
}

function finish(title, text) {
  $('done-title').textContent = title;
  $('done-text').textContent = text;
  show('done');
}

async function startClip() {
  show('clip');
  $('who').textContent = cfg.user?.email ? `Signed in as ${cfg.user.email}` : '';
  say($('msg'), 'Reading this page…');
  for (const id of ['matches-box', 'new-box', 'search-box']) $(id).hidden = true;
  try {
    page = await env.capture();
  } catch (e) {
    $('page-title').textContent = '';
    return say($('msg'), e.message, 'bad');
  }
  $('kind').textContent = KIND[page.kind] || 'Web page';
  $('page-title').textContent = page.profile?.name || page.title || page.url;
  $('page-meta').textContent = `${hostOf(page.url)} · ${page.selection ? 'your selected text' : `${page.text.length.toLocaleString()} characters`}`;
  if (page.text.length < 20 && !page.profile?.name) return say($('msg'), 'There is hardly any text on this page. Scroll so the content loads, or select the part you want, then open the clipper again.', 'bad');

  try {
    const { matches, suggestion } = await api('/clips/match', { clip: page });
    say($('msg'), matches.length ? '' : suggestion ? 'This person is not in your contacts yet.' : 'No matching contact found.');
    const list = $('matches');
    list.replaceChildren(...matches.map((m) => contactRow(m, 'Add here', m.reason)));
    $('matches-box').hidden = !matches.length;
    if (suggestion) {
      $('n-first').value = suggestion.firstName || '';
      $('n-last').value = suggestion.lastName || '';
      $('n-title').value = suggestion.title || '';
      $('n-company').value = suggestion.company || '';
      $('n-email').value = '';
      $('new-box').hidden = false;
    }
    $('search-title').textContent = matches.length || suggestion ? 'Or pick another contact' : 'Pick a contact';
    $('search-box').hidden = false;
  } catch (e) {
    handle(e);
  }
}

$('add-new').addEventListener('click', async () => {
  const btn = $('add-new');
  btn.disabled = true;
  try {
    const fields = { firstName: $('n-first').value, lastName: $('n-last').value, title: $('n-title').value, company: $('n-company').value, email: $('n-email').value };
    const r = await api('/clips/new-contact', { clip: page, fields });
    finish(r.existing ? 'Already a contact' : 'Contact added', `${r.contact.name}${r.contact.company ? ` at ${r.contact.company}` : ''}${r.existing ? ' was already in your list; the page is saved to them.' : ' is in your list with this page saved.'}`);
  } catch (e) {
    btn.disabled = false;
    handle(e);
  }
});

let allContacts = null;
let searchTimer = null;
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const q = $('search').value.trim().toLowerCase();
    if (q.length < 2) return $('results').replaceChildren();
    try {
      if (!allContacts) allContacts = (await api('/contacts')).contacts;
      const hits = allContacts
        .filter((c) => `${c.firstName} ${c.lastName} ${c.company} ${c.email}`.toLowerCase().includes(q))
        .slice(0, 8)
        .map((c) => ({ id: c.id, name: `${c.firstName || ''} ${c.lastName || ''}`.trim() || c.email, title: c.title, company: c.company }));
      $('results').replaceChildren(...hits.map((c) => contactRow(c, 'Add here')));
    } catch (e) {
      handle(e);
    }
  }, 200);
});

$('open-app').addEventListener('click', () => env.open(`${cfg.server}/#today`));

/* ---------- start ---------- */

(async () => {
  cfg = await env.load();
  if (cfg.server && cfg.key) startClip();
  else startSetup();
})();
