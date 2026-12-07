// Glue between the rules (logic.js), storage (db.js) and AI (ai.js).
// Every action re-reads the contact from storage first, so a stale screen can't break a rule.

import * as L from './lib/logic.js';
import * as db from './lib/db.js';
import * as ai from './lib/ai.js';
import * as outlook from './lib/outlook.js';
import * as gmail from './lib/gmail.js';

/** The mailbox chosen in Settings (Outlook or Gmail). Both expose the same functions. */
export const mailboxFor = (settings) => (L.sendVia(settings) === 'gmail' ? gmail : outlook);
/** Call from a button click before sending or checking: Gmail may need to renew its hourly sign-in in a pop-up. */
export async function prepareMailbox() {
  const settings = await db.getSettings();
  if (L.sendVia(settings) === 'gmail') await gmail.ensureToken(settings);
}

async function run(contactId, fn) {
  const contact = await db.getContact(contactId);
  if (!contact) return { ok: false, reason: 'That contact no longer exists.' };
  const r = fn(contact);
  if (r.ok) await db.commit(r.contact, r.activities);
  return r;
}

export async function markSent(contactId, draft) {
  const [settings, activities] = await Promise.all([db.getSettings(), db.allActivities()]);
  const now = new Date();
  const r = await run(contactId, (c) => L.applySent(c, draft, settings, now, L.sendsToday(activities, now)));
  if (r.ok) await db.deleteDraft(db.draftKey(contactId));
  return r;
}

export async function markReplySent(contactId, draft) {
  const r = await run(contactId, (c) => L.applyReplySent(c, draft));
  if (r.ok) await db.deleteDraft(db.draftKey(contactId));
  return r;
}

/** After a reply or meeting, pause everyone else at that company (if the setting is on). */
async function pauseColleagues(r) {
  if (!r.ok) return r;
  const settings = await db.getSettings();
  if (settings.pauseCompanyOnReply === false) return { ...r, paused: 0 };
  const updates = L.companyPause(r.contact, await db.allContacts());
  for (const u of updates) await db.commit(u.contact, u.activities);
  return { ...r, paused: updates.length };
}

export const logReply = async (id, sentiment) => pauseColleagues(await run(id, (c) => L.applyReply(c, sentiment)));
export const logMeeting = async (id) => pauseColleagues(await run(id, (c) => L.applyMeeting(c)));

/** Put everyone paused at this contact's company back in the queue. */
export async function resumeCompany(contactId) {
  const contact = await db.getContact(contactId);
  if (!contact) return { ok: false, reason: 'That contact no longer exists.', resumed: 0 };
  const updates = L.companyResume(contact, await db.allContacts());
  for (const u of updates) await db.commit(u.contact, u.activities);
  return { ok: true, resumed: updates.length };
}
export const logBounce = (id) => run(id, (c) => L.applyBounce(c));
export const logOptOut = (id) => run(id, (c) => L.applyOptOut(c));
export const neverEmail = (id) => run(id, (c) => L.applySuppress(c));
export const skipToday = (id) => run(id, (c) => L.applySkip(c));
export const reopen = (id) => run(id, (c) => L.applyReopen(c));
export const editContact = (id, patch) => run(id, (c) => L.applyEdit(c, patch));
export const setLinkedInStatus = (id, status) => run(id, (c) => L.applyLinkedInStatus(c, status));

export async function linkedInRequested(contactId, note) {
  const r = await run(contactId, (c) => L.applyLinkedInRequest(c, note));
  if (r.ok) await db.deleteDraft(db.draftKey(contactId, 'li'));
  return r;
}

/** One outcome name -> the right rule. Used by the reply box and the contact drawer. */
export function logOutcome(contactId, outcome) {
  switch (outcome) {
    case 'positive': case 'neutral': case 'negative': return logReply(contactId, outcome);
    case 'meeting': return logMeeting(contactId);
    case 'bounced': return logBounce(contactId);
    case 'optout': return logOptOut(contactId);
    case 'suppressed': return neverEmail(contactId);
    default: return Promise.resolve({ ok: false, reason: 'Unknown outcome.' });
  }
}

/* ---------- AI research ---------- */

/** Search the web for the contact's company and keep the result on the contact (not in the notes). */
export async function researchWeb(contactId) {
  const [settings, contact] = await Promise.all([db.getSettings(), db.getContact(contactId)]);
  if (!contact) return { ok: false, reason: 'That contact no longer exists.' };
  const research = await ai.researchCompany({ contact, settings });
  return run(contactId, (c) => L.applyResearch(c, research));
}

/** Pull facts out of text the user copied from LinkedIn or a website. */
export async function researchPaste(contactId, text) {
  const [settings, contact] = await Promise.all([db.getSettings(), db.getContact(contactId)]);
  if (!contact) return { ok: false, reason: 'That contact no longer exists.' };
  const research = await ai.researchFromText({ contact, text, settings });
  const r = await run(contactId, (c) => L.applyResearch(c, research));
  return { ...r, truncated: research.truncated };
}

/** Copy the facts the user ticked into the research notes. */
export async function addFactsToNotes(contactId, facts) {
  const contact = await db.getContact(contactId);
  if (!contact) return { ok: false, reason: 'That contact no longer exists.' };
  const notes = L.notesWithFacts(contact.notes, facts);
  if (notes === (contact.notes || '').trim()) return { ok: true, unchanged: true };
  return editContact(contactId, { notes });
}

export function threadOf(contactId, activities) {
  return activities
    .filter((a) => a.contactId === contactId && a.type === 'email_sent')
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/** Generate an email draft for review and save it. Never sends anything. */
export async function draftEmail(contact, kind, { settings, activities, existing }) {
  const d = await ai.generateDraft({ contact, kind, step: contact.step || 1, thread: threadOf(contact.id, activities), settings });
  const draft = {
    key: db.draftKey(contact.id), contactId: contact.id, kind,
    subject: d.subject, body: d.body, angle: d.angle, evidenceUsed: d.evidenceUsed, lowEvidence: d.lowEvidence,
    // Keep a CC the user already edited; otherwise manager on first-touch only.
    cc: existing && existing.kind === kind && existing.cc !== undefined ? existing.cc : L.defaultCc(kind, settings),
  };
  await db.putDraft(draft);
  return draft;
}

export async function draftLinkedInNote(contact, { settings }) {
  const note = await ai.generateLinkedInNote({ contact, settings });
  const draft = { key: db.draftKey(contact.id, 'li'), contactId: contact.id, kind: 'linkedin', note };
  await db.putDraft(draft);
  return draft;
}

export async function addOne(fields, existingContacts) {
  const c = L.newContact(fields);
  if (!c.firstName && !c.lastName) return { ok: false, reason: 'Add a name.' };
  if (c.email && !L.isValidEmail(c.email)) return { ok: false, reason: 'That email address does not look right.' };
  if (!c.email && !L.linkedinSlug(c.linkedin)) return { ok: false, reason: 'Add an email address or a LinkedIn profile URL.' };
  const dup = L.findDuplicate(c, existingContacts);
  if (dup) return { ok: false, reason: `Already in your contacts: ${L.fullName(dup)}${dup.company ? ' at ' + dup.company : ''}.` };
  await db.addContacts([c]);
  return { ok: true };
}

export async function importFile(rows, mapping, campaign) {
  const existing = await db.allContacts();
  const { toAdd, report } = L.importRows(rows, mapping, existing, campaign);
  if (toAdd.length) await db.addContacts(toAdd);
  return report;
}

export function loadExamples() {
  const mapping = Object.fromEntries(L.IMPORT_FIELDS.map(([f]) => [f, f === 'fullName' ? '' : f]));
  return importFile(L.EXAMPLE_CONTACTS.map((c) => ({ ...c })), mapping, L.EXAMPLE_CAMPAIGN);
}

export function download(filename, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let done = false;
    try { done = document.execCommand('copy'); } catch { done = false; }
    ta.remove();
    return done;
  }
}

/* ---------- Outlook or Gmail: send approved drafts, check replies ---------- */

/** Mark a draft as reviewed and ready to send (or take that back). */
export async function setApproved(contactId, approved) {
  const drafts = (await db.loadAll()).drafts;
  const d = drafts.get(db.draftKey(contactId));
  if (!d) return { ok: false, reason: 'Write the email first.' };
  if (approved && !(String(d.subject || '').trim() && String(d.body || '').trim())) return { ok: false, reason: 'The email needs a subject and a body.' };
  await db.putDraft({ ...d, approved: !!approved, updatedAt: Date.now() });
  return { ok: true };
}

/**
 * Send one approved draft through the connected mailbox (Outlook or Gmail) and record it exactly like "I sent it".
 * Checks every rule first (first-touch guard, stop statuses, daily cap) so nothing is sent that the rules forbid.
 */
export async function sendViaMailbox(contactId) {
  const [settings, activities, data] = await Promise.all([db.getSettings(), db.allActivities(), db.loadAll()]);
  const contact = await db.getContact(contactId);
  const d = data.drafts.get(db.draftKey(contactId));
  if (!contact || !d) return { ok: false, reason: 'Nothing to send.' };
  if (!d.approved) return { ok: false, reason: 'Not approved yet.' };
  const now = new Date();
  const dry = d.kind === 'reply'
    ? L.applyReplySent(contact, d, now)
    : L.applySent(contact, d, settings, now, L.sendsToday(activities, now));
  if (!dry.ok) return dry;
  const via = L.sendVia(settings);
  const sent = await mailboxFor(settings).sendEmail(settings, {
    to: contact.email,
    cc: L.parseAddressList(d.cc),
    subject: d.subject,
    html: L.emailHtml(d.body, settings),
    text: d.body,
    conversationId: d.kind === 'first' ? '' : contact.outlookConversationId || '',
  });
  const payload = { ...d, via, conversationId: sent.conversationId };
  return d.kind === 'reply' ? markReplySent(contactId, payload) : markSent(contactId, payload);
}

/**
 * Look in the connected inbox (Outlook or Gmail) for replies, bounces and out-of-office messages since the last check.
 * Replies stop the sequence (and pause the company); bounces mark the contact bounced.
 */
export async function checkMailboxReplies() {
  const settings = await db.getSettings();
  const since = settings.lastReplyCheckAt || new Date(Date.now() - 14 * 86400000).toISOString();
  const started = new Date().toISOString();
  const via = L.sendVia(settings);
  const messages = await mailboxFor(settings).inboxSince(settings, since);
  const found = { replies: 0, bounces: 0, auto: 0, paused: 0 };
  // Contacts are read once and again only after a message changed one of them.
  let contacts = await db.allContacts();
  for (const msg of messages.reverse()) {
    if (!contacts) contacts = await db.allContacts();
    const hit = L.classifyInbound(msg, contacts);
    if (!hit) continue;
    if (hit.type === 'auto') { found.auto++; continue; }
    contacts = null;
    if (hit.type === 'bounce') {
      const r = await run(hit.contact.id, (c) => L.applyBounce(c));
      if (r.ok) found.bounces++;
      continue;
    }
    const r = await pauseColleagues(await run(hit.contact.id, (c) => L.applyDetectedReply(c, msg, new Date(), via)));
    if (r.ok) { found.replies++; found.paused += r.paused || 0; }
  }
  await db.saveSettings({ ...(await db.getSettings()), lastReplyCheckAt: started });
  return { ok: true, ...found, checked: messages.length };
}

/* ---------- pages clipped with the browser extension ---------- */

/** Turn a clipped page into research facts (same AI step as pasting text), then mark it done. */
export async function researchClip(contactId, clipId) {
  const contact = await db.getContact(contactId);
  const clip = (contact?.clips || []).find((c) => c.id === clipId);
  if (!clip) return { ok: false, reason: 'That clipped page is gone.' };
  const r = await researchPaste(contactId, L.clipForResearch(clip));
  if (r.ok) await run(contactId, (c) => L.applyClipDone(c, clipId));
  return r;
}

export const removeClip = (contactId, clipId) => run(contactId, (c) => L.applyClipDone(c, clipId, true));
