// All business rules live here as pure functions.
// No React, no storage, no network: this file can move to a server unchanged.

export const STATUS_LABELS = {
  new: 'New',
  in_sequence: 'In sequence',
  replied: 'Replied',
  meeting: 'Meeting booked',
  no_response: 'No response',
  bounced: 'Bounced',
  optout: 'Opted out',
  suppressed: 'Never email',
  paused: 'Paused (company replied)',
};
export const STATUSES = Object.keys(STATUS_LABELS);

// Statuses that must never receive a follow-up.
export const NO_FOLLOWUP_STATUSES = ['replied', 'meeting', 'bounced', 'optout', 'suppressed', 'paused'];

export const SENTIMENT_LABELS = { positive: 'Interested', neutral: 'Neutral', negative: 'Not interested' };

export const DEFAULT_PITCH =
  'TalentiFi-X is a human-led, AI-assisted recruitment firm: AI helps map and screen the market, and experienced recruiters vet every candidate and make the final call. ' +
  'Services: permanent placement, niche and leadership (executive) search, contract staffing and contract-to-hire. ' +
  'Tech roles: engineering, QA, data, AI/ML, cloud, cybersecurity, product, including GCC hiring. ' +
  'Non-tech roles: sales, business development, operations, collections. ' +
  'We focus on precision hiring for specialised and mid-senior roles at technology, fintech and BFSI companies.';

export const DEFAULT_SETTINGS = {
  key: 'main',
  senderName: '',
  senderTitle: 'Business Development Manager',
  senderCompany: 'TalentiFi-X',
  managerEmail: '',
  followUpGaps: '3, 5, 7',
  skipWeekends: true,
  dailyCap: 40,
  mailClient: 'outlook_work',
  signature: '',
  pitch: DEFAULT_PITCH,
  pauseCompanyOnReply: true,
  theme: 'light',
  orderByAccount: true,
  emailFont: 'Aptos',
  emailFontSize: 11,
  outlookClientId: '',
  outlookTenant: 'organizations',
  sendVia: 'outlook', // 'outlook' | 'gmail': which mailbox bulk sending and reply checks use
  gmailClientId: '', // empty: the server's Sign in with Google client ID is used
  sendPaceSeconds: 3,
  checkRepliesMinutes: 10,
  icpBest: 'Fintech, BFSI, Banking, Insurance, NBFC, Financial services, Payments, Lending, Wealth',
  icpGood: 'Technology, Software, SaaS, IT services, Internet, Cloud, Cybersecurity, Analytics, GCC',
  aiProvider: 'templates',
  aiKey: '',
  aiModel: '',
};

/* ---------- small helpers ---------- */

const pad = (n) => String(n).padStart(2, '0');
const clean = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

export function addDays(date, n) {
  const x = new Date(date);
  x.setDate(x.getDate() + n);
  return x;
}

export function parseGaps(text) {
  const src = Array.isArray(text) ? text.join(',') : String(text ?? '');
  return src
    .split(/[,\s;]+/)
    .map((s) => parseInt(s, 10))
    .filter((n) => Number.isFinite(n) && n > 0);
}

/** Date (YYYY-MM-DD) of the next follow-up. Saturday/Sunday move to Monday. */
export function nextFollowUpDate(from, gapDays, skipWeekends = true) {
  let d = addDays(from, gapDays);
  if (skipWeekends) {
    const w = d.getDay();
    if (w === 6) d = addDays(d, 2);
    else if (w === 0) d = addDays(d, 1);
  }
  return dayKey(d);
}

export function wordCount(text) {
  const t = clean(text);
  return t ? t.split(/\s+/).length : 0;
}

export function fullName(c) {
  return [clean(c.firstName), clean(c.lastName)].filter(Boolean).join(' ') || clean(c.email) || 'Unnamed contact';
}

/* ---------- email / duplicates ---------- */

export function normaliseEmail(email) {
  return clean(email).toLowerCase();
}

export function isValidEmail(email) {
  const e = normaliseEmail(email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && !e.includes('..');
}

/** "https://www.linkedin.com/in/Asha-Rao-123/?x=1" -> "asha-rao-123" */
export function linkedinSlug(url) {
  const m = clean(url).match(/linkedin\.com\/(?:in|pub)\/([^/?#\s]+)/i);
  if (!m) return '';
  let slug = m[1];
  try { slug = decodeURIComponent(slug); } catch { /* keep raw */ }
  return slug.toLowerCase();
}

const COMPANY_NOISE = new Set([
  'pvt', 'private', 'ltd', 'limited', 'inc', 'incorporated', 'llc', 'llp', 'plc', 'corp', 'corporation',
  'co', 'company', 'technologies', 'technology', 'tech', 'solutions', 'services', 'systems', 'software',
  'labs', 'india', 'global', 'group', 'holdings', 'international', 'the',
]);

export function normaliseCompany(name) {
  const words = clean(name).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  const kept = words.filter((w) => !COMPANY_NOISE.has(w));
  return (kept.length ? kept : words).join(' ');
}

export function normaliseName(c) {
  return [clean(c.firstName), clean(c.lastName)].join(' ').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Keys used to spot the same person twice: email, LinkedIn slug, name + company. */
export function dedupeKeys(c) {
  const keys = [];
  const email = normaliseEmail(c.email);
  if (email) keys.push(`e:${email}`);
  const slug = linkedinSlug(c.linkedin);
  if (slug) keys.push(`l:${slug}`);
  const name = normaliseName(c);
  const company = normaliseCompany(c.company);
  if (name && company) keys.push(`n:${name}|${company}`);
  return keys;
}

export function buildDedupeIndex(contacts) {
  const idx = new Map();
  for (const c of contacts) for (const k of dedupeKeys(c)) if (!idx.has(k)) idx.set(k, c);
  return idx;
}

export function findDuplicate(contact, contactsOrIndex) {
  const idx = contactsOrIndex instanceof Map ? contactsOrIndex : buildDedupeIndex(contactsOrIndex);
  for (const k of dedupeKeys(contact)) if (idx.has(k)) return idx.get(k);
  return null;
}

/* ---------- import ---------- */

export const IMPORT_FIELDS = [
  ['firstName', 'First name'], ['lastName', 'Last name'], ['fullName', 'Full name'], ['title', 'Job title'],
  ['company', 'Company'], ['email', 'Email'], ['linkedin', 'LinkedIn URL'], ['industry', 'Industry'],
  ['city', 'City'], ['phone', 'Phone'], ['notes', 'Research notes / remarks'],
];

const ALIASES = {
  firstName: ['firstname', 'first', 'givenname'],
  lastName: ['lastname', 'last', 'surname', 'familyname'],
  fullName: ['name', 'fullname', 'contactname', 'poc', 'pocname', 'contactperson', 'pointofcontact'],
  title: ['title', 'jobtitle', 'designation', 'position', 'role', 'poctitle', 'pocdesignation'],
  company: ['company', 'companyname', 'organization', 'organisation', 'account', 'accountname', 'companynameforemails', 'employer'],
  email: ['email', 'emailaddress', 'workemail', 'businessemail', 'emailid'],
  linkedin: ['personlinkedinurl', 'linkedinurl', 'linkedin', 'linkedinprofile', 'linkedinprofileurl', 'profileurl'],
  industry: ['industry', 'sector', 'vertical'],
  city: ['city', 'location', 'personcity'],
  phone: ['phone', 'phonenumber', 'contact', 'contactnumber', 'contactno', 'mobile', 'mobilephone', 'mobilenumber', 'workdirectphone', 'directphone', 'corporatephone'],
  notes: ['notes', 'researchnotes', 'research', 'note', 'comments', 'remarks', 'remark', 'news', 'trends', 'newstrends', 'newsandtrends', 'anyremarks'],
};

const normHeader = (h) => clean(h).toLowerCase().replace(/[^a-z0-9]/g, '');

/** Guess which file column feeds each field. Returns { field: header } (missing fields are ''). */
export function autoMapColumns(headers) {
  const mapping = {};
  const used = new Set();
  for (const [field] of IMPORT_FIELDS) {
    mapping[field] = '';
    for (const alias of ALIASES[field]) {
      const hit = headers.find((h) => !used.has(h) && normHeader(h) === alias);
      if (hit) { mapping[field] = hit; used.add(hit); break; }
    }
  }
  return mapping;
}

export function newContact(fields = {}, now = new Date()) {
  const email = normaliseEmail(fields.email);
  return {
    firstName: clean(fields.firstName),
    lastName: clean(fields.lastName),
    title: clean(fields.title),
    company: clean(fields.company),
    email,
    linkedin: clean(fields.linkedin),
    industry: clean(fields.industry),
    city: clean(fields.city),
    phone: clean(fields.phone),
    notes: clean(fields.notes),
    campaign: clean(fields.campaign),
    status: 'new',
    step: 0,
    nextFollowUpAt: null,
    lastSentAt: null,
    firstSubject: '',
    replySentiment: null,
    linkedinStatus: 'none',
    skipUntil: null,
    createdAt: new Date(now).toISOString(),
  };
}

export function rowToFields(row, mapping) {
  const get = (f) => (mapping[f] ? clean(row[mapping[f]]) : '');
  let firstName = get('firstName');
  let lastName = get('lastName');
  const full = get('fullName');
  if (!firstName && !lastName && full) {
    const parts = full.split(/\s+/);
    firstName = parts.shift() || '';
    lastName = parts.join(' ');
  }
  return {
    firstName, lastName, title: get('title'), company: get('company'), email: get('email'),
    linkedin: get('linkedin'), industry: get('industry'), city: get('city'), phone: get('phone'), notes: get('notes'),
  };
}

/**
 * Turn file rows into contacts to add, plus a report.
 * - invalid email + LinkedIn URL  -> kept as LinkedIn-only
 * - invalid email, no LinkedIn    -> dropped (counted as invalid)
 * - nothing usable                -> skipped
 */
export function importRows(rows, mapping, existingContacts = [], campaign = '', now = new Date()) {
  const report = { total: rows.length, added: 0, dupDb: 0, dupFile: 0, invalidEmail: 0, linkedinOnly: 0, skipped: 0 };
  const dbIndex = buildDedupeIndex(existingContacts);
  const fileIndex = new Map();
  const toAdd = [];
  for (const row of rows) {
    const f = rowToFields(row, mapping);
    const hasEmailText = !!f.email;
    const emailOk = isValidEmail(f.email);
    const hasLinkedin = !!linkedinSlug(f.linkedin);
    const hasIdentity = !!(f.firstName || f.lastName || f.email || hasLinkedin);
    if (!hasIdentity) { report.skipped++; continue; }
    if (hasEmailText && !emailOk) {
      report.invalidEmail++;
      if (!hasLinkedin) continue;
      f.email = '';
    }
    if (!f.email && !hasLinkedin) { report.skipped++; continue; }
    const c = newContact({ ...f, campaign }, now);
    if (findDuplicate(c, dbIndex)) { report.dupDb++; continue; }
    if (findDuplicate(c, fileIndex)) { report.dupFile++; continue; }
    for (const k of dedupeKeys(c)) fileIndex.set(k, c);
    if (!c.email) report.linkedinOnly++;
    toAdd.push(c);
    report.added++;
  }
  return { toAdd, report };
}

/** Activities to store when a contact is first added (ids filled in by the caller). */
export function addedActivities(contact, now = new Date()) {
  const at = new Date(now).toISOString();
  const acts = [{ contactId: contact.id, type: 'added', at }];
  if (clean(contact.notes)) acts.push({ contactId: contact.id, type: 'researched', at });
  return acts;
}

/* ---------- scoring ---------- */

const has = (text, re) => re.test(text);

export function tierFor(score) {
  return score >= 70 ? 'hot' : score >= 45 ? 'warm' : 'cold';
}
export const TIER_LABELS = { hot: 'Hot', warm: 'Warm', cold: 'Cold' };

/** Score 0-100 with plain-language reasons. */
const STRONG_HIRING = /\b(hiring|hires?|open roles?|openings?|vacanc\w+|job posts?|job openings?|recruit\w*|headcount|backfill\w*|attrition|talent shortage)\b/i;
const GROWTH = /\b(expan\w+|funding|funded|raised|series [a-e]|growth|growing|new (office|centre|center|hub|product|market)|launch\w*|scal\w+|acqui\w+|ipo|gcc)\b/i;

const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** "Fintech, BFSI" -> /\b(fintech|bfsi)/i, or null when empty. */
export function icpRegex(list) {
  const terms = String(list || '').split(/[,;\n]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  return terms.length ? new RegExp(`\\b(${terms.map(escapeRe).join('|')})`, 'i') : null;
}

/**
 * Score 0-100 with plain-language reasons. settings (optional) gives the target industries:
 * seniority 25 · function 20 · industry fit 20 · buying signal 25 · contact quality 10.
 */
export function scoreContact(c, settings = DEFAULT_SETTINGS) {
  const title = clean(c.title).toLowerCase();
  const industry = `${clean(c.industry)} ${clean(c.company)}`.toLowerCase();
  const notes = clean(c.notes);
  const facts = (c.research?.facts || []).filter(Boolean);
  const reasons = [];
  let score = 0;
  const add = (pts, text) => { score += pts; reasons.push({ points: pts, text }); };

  // Seniority (max 25)
  if (has(title, /\b(avp|assistant vice president|senior manager|sr\.? manager|general manager|gm|associate director)\b/)) add(14, 'Senior manager level');
  else if (has(title, /\b(chief|c[efotimhpr]o|chro|cxo|founder|co-?founder|owner|president|vp|svp|evp|vice president|managing director|partner)\b/)) add(25, 'C-level / VP');
  else if (has(title, /\b(head|director)\b/)) add(20, 'Head / Director');
  else if (has(title, /\b(manager|lead|principal)\b/)) add(8, 'Manager level');
  else add(3, title ? 'Junior or unclear seniority' : 'No job title');

  // Function (max 20)
  if (has(title, /\b(talent|recruit\w*|hr|human resources?|people|chro|staffing|vendor\w*|procurement|workforce|hiring)\b/)) add(20, 'Owns hiring or vendors');
  else if (has(title, /\b(engineering|technology|technical|cto|cio|ciso|data|product|qa|quality|cloud|security|cybersecurity|it|devops|ai|ml|software|platform|infrastructure|analytics)\b/)) add(15, 'Tech hiring manager');
  else if (has(title, /\b(ceo|coo|cfo|founder|co-?founder|owner|president|managing director|sales|operations|business|collections|finance|revenue|growth|strategy|risk|credit)\b/)) add(10, 'Business leader');
  else add(3, 'Function unclear');

  // Industry fit against the target industries (max 20)
  const best = icpRegex(settings?.icpBest ?? DEFAULT_SETTINGS.icpBest);
  const good = icpRegex(settings?.icpGood ?? DEFAULT_SETTINGS.icpGood);
  if (best && best.test(industry)) add(20, 'Best-fit industry');
  else if (good && good.test(industry)) add(14, 'Good-fit industry');
  else add(4, industry.trim() ? 'Outside target industries' : 'Industry unknown');

  // Buying signal from notes or AI research (max 25)
  const evidence = [notes, ...facts.map((f) => f.text)].join(' ');
  if (facts.some((f) => f.kind === 'hiring') || STRONG_HIRING.test(evidence)) add(25, 'Hiring signal');
  else if (facts.some((f) => ['funding', 'expansion', 'leadership'].includes(f.kind)) || GROWTH.test(evidence)) add(15, 'Growth signal');
  else if (evidence.trim()) add(6, 'Research notes, no buying signal');

  // Contact quality (max 10)
  if (isValidEmail(c.email)) add(10, 'Valid email');
  else if (linkedinSlug(c.linkedin)) add(5, 'LinkedIn only');

  score = Math.max(0, Math.min(100, score));
  const tier = tierFor(score);
  return { score, tier, reasons };
}

/* ---------- sending rules ---------- */

/** Manager is CC'd on first-touch emails only. Always editable afterwards. */
export function defaultCc(kind, settings) {
  return kind === 'first' ? normaliseEmail(settings?.managerEmail) : '';
}

export function followUpSubject(originalSubject) {
  const s = clean(originalSubject).replace(/^(re:\s*)+/i, '');
  return `Re: ${s || 'my earlier note'}`;
}

/** Which email may go to this contact next: 'first', 'followup' or null. */
export function nextEmailKind(contact) {
  if (!isValidEmail(contact.email)) return null;
  if (contact.status === 'new' && !(contact.step > 0)) return 'first';
  if (contact.status === 'in_sequence') return 'followup';
  return null;
}

export function canFollowUp(contact) {
  return nextEmailKind(contact) === 'followup';
}

const isOutbound = (a) => a.type === 'email_sent' && (a.kind === 'first' || a.kind === 'followup');

/** First emails + follow-ups sent on the given local day. */
export function sendsToday(activities, now = new Date()) {
  const today = dayKey(now);
  return activities.filter((a) => isOutbound(a) && dayKey(a.at) === today).length;
}

export function capFor(settings) {
  const n = parseInt(settings?.dailyCap, 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_SETTINGS.dailyCap;
}

const fail = (reason) => ({ ok: false, reason });
const ok = (contact, activities) => ({ ok: true, contact, activities });
const iso = (now) => new Date(now).toISOString();

/**
 * Record that the user sent the drafted email.
 * draft: { kind?, subject, body, angle, cc }
 */
export function applySent(contact, draft, settings, now = new Date(), sentToday = 0) {
  const kind = nextEmailKind(contact);
  if (draft?.kind === 'first' && (contact.step > 0 || contact.status !== 'new')) {
    return fail('This contact already got a first email. They can only get follow-ups now.');
  }
  if (!kind) {
    if (!isValidEmail(contact.email)) return fail('This contact has no valid email address.');
    return fail(`${STATUS_LABELS[contact.status] || contact.status}: no more emails for this contact.`);
  }
  if (draft?.kind && draft.kind !== kind) return fail('No first email has been sent to this contact yet.');
  const cap = capFor(settings);
  if (sentToday >= cap) return fail(`Daily cap of ${cap} emails reached. Carry on tomorrow.`);

  const gaps = parseGaps(settings?.followUpGaps);
  const step = (contact.step || 0) + 1;
  const gap = gaps[step - 1];
  const hasNext = gap !== undefined;
  const subject = kind === 'first' ? clean(draft?.subject) : clean(draft?.subject) || followUpSubject(contact.firstSubject);
  const updated = {
    ...contact,
    step,
    status: hasNext ? 'in_sequence' : 'no_response',
    nextFollowUpAt: hasNext ? nextFollowUpDate(now, gap, settings?.skipWeekends !== false) : null,
    lastSentAt: iso(now),
    firstSubject: kind === 'first' ? subject : contact.firstSubject,
    outlookConversationId: clean(draft?.conversationId) || contact.outlookConversationId || '',
    skipUntil: null,
  };
  const activity = {
    contactId: contact.id, type: 'email_sent', kind, step, subject,
    body: clean(draft?.body), angle: clean(draft?.angle), cc: clean(draft?.cc), at: iso(now),
    via: clean(draft?.via) || 'manual',
  };
  return ok(updated, [activity]);
}

/** Our answer to their reply. Logged, but does not move the sequence. */
export function applyReplySent(contact, draft, now = new Date()) {
  return ok({ ...contact, lastSentAt: iso(now), skipUntil: null }, [{
    contactId: contact.id, type: 'email_sent', kind: 'reply', step: contact.step || 0,
    subject: clean(draft?.subject), body: clean(draft?.body), angle: clean(draft?.angle), cc: clean(draft?.cc), at: iso(now),
  }]);
}

export function applyReply(contact, sentiment = 'neutral', now = new Date()) {
  const keepMeeting = contact.status === 'meeting' && sentiment !== 'negative';
  return ok(
    { ...contact, status: keepMeeting ? 'meeting' : 'replied', replySentiment: sentiment, replyNeedsReview: false, nextFollowUpAt: null, skipUntil: null },
    [{ contactId: contact.id, type: 'reply', sentiment, at: iso(now) }],
  );
}

export function applyMeeting(contact, now = new Date()) {
  return ok(
    { ...contact, status: 'meeting', replySentiment: contact.replySentiment || 'positive', nextFollowUpAt: null, skipUntil: null },
    [{ contactId: contact.id, type: 'meeting', at: iso(now) }],
  );
}

export function applyBounce(contact, now = new Date()) {
  return ok({ ...contact, status: 'bounced', nextFollowUpAt: null, skipUntil: null }, [{ contactId: contact.id, type: 'bounce', at: iso(now) }]);
}

export function applyOptOut(contact, now = new Date()) {
  return ok({ ...contact, status: 'optout', nextFollowUpAt: null }, [{ contactId: contact.id, type: 'optout', at: iso(now) }]);
}

export function applySuppress(contact, now = new Date()) {
  return ok({ ...contact, status: 'suppressed', nextFollowUpAt: null }, [{ contactId: contact.id, type: 'suppressed', at: iso(now) }]);
}

export function applyLinkedInRequest(contact, note = '', now = new Date()) {
  return ok({ ...contact, linkedinStatus: 'requested', skipUntil: null }, [{ contactId: contact.id, type: 'linkedin_request', note: clean(note), at: iso(now) }]);
}

export function applyLinkedInStatus(contact, status, now = new Date()) {
  const acts = status === 'connected' && contact.linkedinStatus !== 'connected'
    ? [{ contactId: contact.id, type: 'linkedin_connected', at: iso(now) }] : [];
  return ok({ ...contact, linkedinStatus: status }, acts);
}

/** Hide from Today until tomorrow. */
export function applySkip(contact, now = new Date()) {
  return ok({ ...contact, skipUntil: dayKey(addDays(now, 1)) }, []);
}

/**
 * Undo a wrong outcome. Never re-opens a first-touch for someone already emailed:
 * if any email went out, they come back as a follow-up due today.
 */
export function applyReopen(contact, now = new Date()) {
  const emailed = (contact.step || 0) > 0;
  return ok(
    { ...contact, status: emailed ? 'in_sequence' : 'new', nextFollowUpAt: emailed ? dayKey(now) : null, replySentiment: null, skipUntil: null },
    [{ contactId: contact.id, type: 'reopened', at: iso(now) }],
  );
}

/** Save edited details. Logs "researched" the first time notes are added. */
export function applyEdit(contact, patch, now = new Date()) {
  const next = { ...contact, ...patch };
  if ('email' in patch) next.email = normaliseEmail(patch.email);
  const acts = !clean(contact.notes) && clean(next.notes) ? [{ contactId: contact.id, type: 'researched', at: iso(now) }] : [];
  return ok(next, acts);
}

/* ---------- Today queues ---------- */

const isSkipped = (c, today) => !!c.skipUntil && c.skipUntil > today;

export function inConversation(c) {
  return c.status === 'meeting' || (c.status === 'replied' && c.replySentiment !== 'negative');
}

/** Other people at the same company who are already talking to us. */
export function companyConversations(contact, contacts) {
  const key = normaliseCompany(contact.company);
  if (!key) return [];
  return contacts.filter((o) => o.id !== contact.id && inConversation(o) && normaliseCompany(o.company) === key);
}

export function buildQueues(contacts, activities, settings, now = new Date()) {
  const today = dayKey(now);
  const cap = capFor(settings);
  const sentToday = sendsToday(activities, now);
  const remaining = Math.max(0, cap - sentToday);
  const withScore = (c) => ({ ...c, _score: scoreContact(c, settings) });

  const eligible = contacts
    .filter((c) => nextEmailKind(c) === 'first' && !isSkipped(c, today))
    .map(withScore)
    .sort((a, b) => b._score.score - a._score.score || fullName(a).localeCompare(fullName(b)));
  const ordered = settings?.orderByAccount === false ? eligible : groupByAccount(eligible);

  const followups = contacts
    .filter((c) => canFollowUp(c) && c.nextFollowUpAt && c.nextFollowUpAt <= today && !isSkipped(c, today))
    .map(withScore)
    .sort((a, b) => a.nextFollowUpAt.localeCompare(b.nextFollowUpAt) || b._score.score - a._score.score);

  const linkedin = contacts
    .filter((c) => {
      if (!linkedinSlug(c.linkedin) || isSkipped(c, today)) return false;
      if (c.linkedinStatus && c.linkedinStatus !== 'none') return false;
      if (['replied', 'meeting', 'optout', 'suppressed', 'paused'].includes(c.status)) return false;
      const noEmail = !isValidEmail(c.email);
      const bounced = c.status === 'bounced';
      const unanswered = (c.step || 0) >= 2 && (c.status === 'in_sequence' || c.status === 'no_response');
      return noEmail || bounced || unanswered;
    })
    .map(withScore)
    .sort((a, b) => b._score.score - a._score.score);

  const replies = contacts
    .filter((c) => c.status === 'replied' && c.replySentiment !== 'negative' && !isSkipped(c, today))
    .map(withScore)
    .sort((a, b) => b._score.score - a._score.score);

  return {
    cap, sentToday, remaining,
    first: ordered.slice(0, remaining),
    firstEligible: eligible.length,
    followups, linkedin, replies,
  };
}

/* ---------- mail client link ---------- */

export const MAIL_CLIENTS = {
  outlook_work: 'Outlook on the web (work account)',
  outlook_com: 'Outlook.com (personal)',
  gmail: 'Gmail',
  mailto: 'Default mail app (mailto)',
};

/** Compose link with to, cc, subject and body pre-filled. Nothing is sent. */
export function outlookLink(client, { to = '', cc = '', subject = '', body = '' }) {
  const enc = encodeURIComponent;
  const parts = [];
  if (client === 'mailto') {
    if (clean(cc)) parts.push(`cc=${enc(clean(cc))}`);
    parts.push(`subject=${enc(subject)}`, `body=${enc(String(body).replace(/\r?\n/g, '\r\n'))}`);
    return `mailto:${enc(clean(to))}?${parts.join('&')}`;
  }
  if (client === 'gmail') {
    parts.push('view=cm', 'fs=1', `to=${enc(clean(to))}`);
    if (clean(cc)) parts.push(`cc=${enc(clean(cc))}`);
    parts.push(`su=${enc(subject)}`, `body=${enc(body)}`);
    return `https://mail.google.com/mail/?${parts.join('&')}`;
  }
  const base = client === 'outlook_com'
    ? 'https://outlook.live.com/mail/0/deeplink/compose'
    : 'https://outlook.office.com/mail/deeplink/compose';
  parts.push(`to=${enc(clean(to))}`);
  if (clean(cc)) parts.push(`cc=${enc(clean(cc))}`);
  parts.push(`subject=${enc(subject)}`, `body=${enc(body)}`);
  return `${base}?${parts.join('&')}`;
}

/* ---------- dashboard ---------- */

const pct = (n, d) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);
const distinct = (acts) => new Set(acts.map((a) => a.contactId)).size;

/**
 * Everything on the dashboard, computed from activities.
 * filters: { days: 7|30|90|0 (all), campaign, industry }
 */
export function computeStats(contacts, activities, filters = {}, now = new Date()) {
  const { days = 0, campaign = '', industry = '' } = filters;
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const inScope = (c) => !!c && (!campaign || c.campaign === campaign) && (!industry || c.industry === industry);
  let since = null;
  if (days > 0) { since = addDays(now, -(days - 1)); since.setHours(0, 0, 0, 0); }

  const scopedAll = activities.filter((a) => inScope(byId.get(a.contactId))).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const until = new Date(now); until.setHours(23, 59, 59, 999);
  const acts = scopedAll.filter((a) => (!since || new Date(a.at) >= since) && new Date(a.at) <= until);
  const of = (type) => acts.filter((a) => a.type === type);

  const firstEmails = acts.filter((a) => a.type === 'email_sent' && a.kind === 'first');
  const followUps = acts.filter((a) => a.type === 'email_sent' && a.kind === 'followup');
  const replies = of('reply');
  const interested = replies.filter((a) => a.sentiment === 'positive');
  const meetings = of('meeting');
  const scopedContacts = contacts.filter(inScope);
  const today = dayKey(now);

  const tiles = {
    meetings: distinct(meetings),
    meetingRate: pct(distinct(meetings), firstEmails.length),
    replies: distinct(replies),
    replyRate: pct(distinct(replies), firstEmails.length),
    interested: distinct(interested),
    activeOpportunities: scopedContacts.filter(inConversation).length,
    firstEmails: firstEmails.length,
    followUps: followUps.length,
    followUpsDue: scopedContacts.filter((c) => canFollowUp(c) && c.nextFollowUpAt && c.nextFollowUpAt <= today).length,
    linkedinRequests: of('linkedin_request').length,
    added: of('added').length,
    researched: distinct(of('researched')),
    bounces: distinct(of('bounce')),
    optouts: distinct(of('optout')),
    emailsSent: firstEmails.length + followUps.length,
    activeAccounts: new Set(scopedContacts.filter(inConversation).map((c) => normaliseCompany(c.company) || `#${c.id}`)).size,
  };

  // Latest reply per contact in the period, by sentiment.
  const lastReply = new Map();
  for (const a of replies) lastReply.set(a.contactId, a.sentiment || 'neutral');
  const replyBreakdown = { positive: 0, neutral: 0, negative: 0 };
  for (const v of lastReply.values()) replyBreakdown[v in replyBreakdown ? v : 'neutral']++;

  // Same-length period just before this one, for the trend chips.
  let trend = null;
  if (days > 0 && !filters._previous) {
    const prev = computeStats(contacts, activities, { ...filters, _previous: true }, addDays(now, -days)).tiles;
    const change = (cur, old) => (old > 0 ? Math.round(((cur - old) / old) * 1000) / 10 : null);
    trend = {
      emailsSent: change(tiles.emailsSent, prev.emailsSent),
      replies: change(tiles.replies, prev.replies),
      meetings: change(tiles.meetings, prev.meetings),
      replyRate: prev.firstEmails > 0 ? Math.round((tiles.replyRate - prev.replyRate) * 10) / 10 : null,
      added: change(tiles.added, prev.added),
    };
  }

  const funnel = [
    { label: 'Contacts added', value: tiles.added },
    { label: 'First email sent', value: distinct(firstEmails) },
    { label: 'Replied', value: tiles.replies },
    { label: 'Interested', value: tiles.interested },
    { label: 'Meeting booked', value: tiles.meetings },
  ];

  const nDays = days > 0 ? days : 30;
  const perDayMap = new Map();
  for (let i = nDays - 1; i >= 0; i--) perDayMap.set(dayKey(addDays(now, -i)), 0);
  for (const a of scopedAll) {
    if (!isOutbound(a)) continue;
    const k = dayKey(a.at);
    if (perDayMap.has(k)) perDayMap.set(k, perDayMap.get(k) + 1);
  }
  const perDay = [...perDayMap].map(([date, count]) => ({ date, count }));

  const indMap = new Map();
  const indRow = (a) => {
    const name = clean(byId.get(a.contactId)?.industry) || 'Unknown';
    if (!indMap.has(name)) indMap.set(name, { industry: name, emailed: new Set(), replied: new Set(), meetings: new Set() });
    return indMap.get(name);
  };
  for (const a of firstEmails) indRow(a).emailed.add(a.contactId);
  for (const a of replies) indRow(a).replied.add(a.contactId);
  for (const a of meetings) indRow(a).meetings.add(a.contactId);
  const byIndustry = [...indMap.values()]
    .map((r) => ({ industry: r.industry, emailed: r.emailed.size, replies: r.replied.size, meetings: r.meetings.size, replyRate: pct(r.replied.size, r.emailed.size) }))
    .sort((a, b) => b.emailed - a.emailed || b.replies - a.replies);

  const angles = angleStats(scopedAll, since);
  return { tiles, funnel, perDay, byIndustry, angles, replyBreakdown, trend };
}

/**
 * "Which angles get replies": each reply is credited to the LAST email sent
 * to that contact before the reply arrived.
 */
export function angleStats(activities, since = null) {
  const sorted = [...activities].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const inRange = (a) => !since || new Date(a.at) >= since;
  const rows = new Map();
  const row = (angle) => {
    const k = clean(angle) || 'No angle recorded';
    if (!rows.has(k)) rows.set(k, { angle: k, sent: 0, replies: 0, interested: 0 });
    return rows.get(k);
  };
  const lastEmail = new Map();
  const credited = new Set();
  for (const a of sorted) {
    if (isOutbound(a)) {
      lastEmail.set(a.contactId, a);
      credited.delete(a.contactId);
      if (inRange(a)) row(a.angle).sent++;
    } else if (a.type === 'reply' && inRange(a)) {
      const email = lastEmail.get(a.contactId);
      if (!email) continue;
      const r = row(email.angle);
      if (!credited.has(a.contactId)) { r.replies++; credited.add(a.contactId); }
      if (a.sentiment === 'positive') r.interested++;
    }
  }
  return [...rows.values()]
    .map((r) => ({ ...r, replyRate: pct(r.replies, r.sent) }))
    .sort((a, b) => b.replies - a.replies || b.sent - a.sent);
}

/* ---------- export ---------- */

const csvCell = (v) => {
  const s = clean(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function contactsToCsv(contacts) {
  const cols = [
    ['First Name', (c) => c.firstName], ['Last Name', (c) => c.lastName], ['Title', (c) => c.title],
    ['Company', (c) => c.company], ['Email', (c) => c.email], ['Person Linkedin Url', (c) => c.linkedin],
    ['Industry', (c) => c.industry], ['City', (c) => c.city], ['Phone', (c) => c.phone], ['Campaign', (c) => c.campaign],
    ['Status', (c) => STATUS_LABELS[c.status] || c.status], ['Score', (c) => scoreContact(c).score],
    ['Emails Sent', (c) => c.step || 0], ['Next Follow-up', (c) => c.nextFollowUpAt || ''],
    ['LinkedIn Status', (c) => c.linkedinStatus || 'none'], ['Research Notes', (c) => c.notes],
  ];
  const lines = [cols.map(([h]) => csvCell(h)).join(',')];
  for (const c of contacts) lines.push(cols.map(([, f]) => csvCell(f(c))).join(','));
  return lines.join('\r\n');
}

/* ---------- example data (all fictional) ---------- */

export const EXAMPLE_CAMPAIGN = 'Example contacts';
export const EXAMPLE_CONTACTS = [
  { firstName: 'Meera', lastName: 'Kulkarni', title: 'Chief Human Resources Officer', company: 'Paylattice Fintech Pvt Ltd', email: 'meera.kulkarni@paylattice.example.com', linkedin: 'https://www.linkedin.com/in/meera-kulkarni-example', industry: 'Fintech', city: 'Mumbai', notes: 'Careers page lists 14 open roles across engineering and risk. Announced expansion into SME lending last month.' },
  { firstName: 'Arjun', lastName: 'Sethi', title: 'VP Engineering', company: 'Northwind Ledger Technologies', email: 'arjun.sethi@northwindledger.example.com', linkedin: 'https://www.linkedin.com/in/arjun-sethi-example', industry: 'Fintech', city: 'Bengaluru', notes: 'Posted about scaling the platform team and hiring senior backend and SRE engineers.' },
  { firstName: 'Farah', lastName: 'Qureshi', title: 'Head of Talent Acquisition', company: 'Bluekite Bank', email: 'farah.qureshi@bluekitebank.example.com', linkedin: 'https://www.linkedin.com/in/farah-qureshi-example', industry: 'Banking', city: 'Mumbai', notes: '' },
  { firstName: 'Rohan', lastName: 'Deshpande', title: 'Director of Data & AI', company: 'Quanta Orchard Software', email: 'rohan.deshpande@quantaorchard.example.com', linkedin: 'https://www.linkedin.com/in/rohan-deshpande-example', industry: 'Technology', city: 'Pune', notes: 'Spoke at a meetup about building an ML platform team from scratch.' },
  { firstName: 'Lakshmi', lastName: 'Venkataraman', title: 'Chief Technology Officer', company: 'Saffron Mutual Insurance', email: 'lakshmi.v@saffronmutual.example.com', linkedin: 'https://www.linkedin.com/in/lakshmi-venkataraman-example', industry: 'Insurance', city: 'Chennai', notes: '' },
  { firstName: 'Kabir', lastName: 'Anand', title: 'Senior Manager, Collections', company: 'Tidewater NBFC', email: 'kabir.anand@tidewaternbfc.example.com', linkedin: 'https://www.linkedin.com/in/kabir-anand-example', industry: 'BFSI', city: 'Delhi', notes: 'Headcount for field collections growing ahead of festive season.' },
  { firstName: 'Sneha', lastName: 'Pillai', title: 'Engineering Manager, QA', company: 'Cobalt Harbor Systems', email: 'sneha.pillai@cobaltharbor.example.com', linkedin: 'https://www.linkedin.com/in/sneha-pillai-example', industry: 'Technology', city: 'Hyderabad', notes: '' },
  { firstName: 'Vikram', lastName: 'Bose', title: 'Co-Founder & CEO', company: 'Lumen Ridge Payments', email: 'vikram.bose@lumenridge.example.com', linkedin: 'https://www.linkedin.com/in/vikram-bose-example', industry: 'Fintech', city: 'Bengaluru', notes: 'Raised a Series A recently; said in an interview that hiring a product leader is the next priority.' },
  { firstName: 'Ananya', lastName: 'Ghosh', title: 'Head of Cybersecurity', company: 'Ironfern Cloud Inc', email: '', linkedin: 'https://www.linkedin.com/in/ananya-ghosh-example', industry: 'Technology', city: 'Gurugram', notes: 'No email found. Active on LinkedIn about cloud security hiring.' },
  { firstName: 'Dev', lastName: 'Malhotra', title: 'Sales Operations Analyst', company: 'Greenpost Logistics', email: 'dev.malhotra@greenpost.example.com', linkedin: 'https://www.linkedin.com/in/dev-malhotra-example', industry: 'Logistics', city: 'Jaipur', notes: '' },
];

/* ---------- AI research ---------- */

export const RESEARCH_MAX_AGE_DAYS = 14;
export const FACT_KINDS = {
  hiring: 'Hiring',
  funding: 'Funding',
  expansion: 'Expansion',
  leadership: 'Leadership change',
  news: 'News',
  person: 'About the person',
  other: 'Other',
};

/** "https://www.example.com/a/b" -> "example.com" */
export function sourceDomain(url) {
  const m = clean(url).match(/^https?:\/\/([^/?#]+)/i);
  return m ? m[1].replace(/^www\./i, '').toLowerCase() : '';
}

/** Research older than this many days is treated as stale. */
export function isResearchFresh(research, now = new Date()) {
  if (!research?.at) return false;
  return (new Date(now) - new Date(research.at)) / 86400000 <= RESEARCH_MAX_AGE_DAYS;
}

/**
 * Fresh research for this contact: their own, or a colleague's at the same company.
 * A colleague's research never carries facts about that colleague as a person.
 */
export function companyResearchFor(contact, contacts, now = new Date()) {
  if (isResearchFresh(contact.research, now)) return { ...contact.research, sharedFrom: null };
  const key = normaliseCompany(contact.company);
  if (!key) return null;
  const other = contacts
    .filter((o) => o.id !== contact.id && o.research?.mode === 'web' && isResearchFresh(o.research, now) && normaliseCompany(o.company) === key)
    .sort((a, b) => String(b.research.at).localeCompare(String(a.research.at)))[0];
  if (!other) return null;
  return {
    ...other.research,
    facts: (other.research.facts || []).filter((f) => f.kind !== 'person'),
    sharedFrom: fullName(other),
  };
}

/** Store AI research on the contact (never in the notes) and log it. */
export function applyResearch(contact, research, now = new Date()) {
  const at = iso(now);
  return ok(
    { ...contact, research: { ...research, at } },
    [{ contactId: contact.id, type: 'ai_research', mode: research.mode, facts: (research.facts || []).length, at }],
  );
}

/** One line per fact for the research notes, e.g. "Hiring 20 engineers (Mar 2026, example.com)". */
export function factToNote(fact) {
  const bits = [clean(fact.date), sourceDomain(fact.source?.url)].filter(Boolean);
  return `${clean(fact.text)}${bits.length ? ` (${bits.join(', ')})` : ''}`;
}

/** Add the chosen facts to the existing notes, skipping any already there. */
export function notesWithFacts(existingNotes, facts) {
  const notes = clean(existingNotes);
  const have = notes.toLowerCase();
  const lines = facts.map(factToNote).filter((l) => l && !have.includes(clean(l).toLowerCase()));
  if (!lines.length) return notes;
  return [notes, ...lines.map((l) => `- ${l}`)].filter(Boolean).join('\n');
}

/* ---------- company (account) pause ---------- */

/**
 * When someone replies, pause everyone else at the same company who is still being emailed.
 * Returns [{ contact, activities }] to save. Contacts already finished are left alone.
 */
export function companyPause(replier, contacts, now = new Date()) {
  const key = normaliseCompany(replier.company);
  if (!key) return [];
  const at = iso(now);
  return contacts
    .filter((o) => o.id !== replier.id && ['new', 'in_sequence'].includes(o.status) && normaliseCompany(o.company) === key)
    .map((o) => ({
      contact: { ...o, status: 'paused', pausedFrom: o.status, pausedNext: o.nextFollowUpAt || null, pausedBy: replier.id, nextFollowUpAt: null },
      activities: [{ contactId: o.id, type: 'account_paused', by: replier.id, at }],
    }));
}

/** Restart everyone paused at this contact's company. Overdue follow-ups become due today. */
export function companyResume(contact, contacts, now = new Date()) {
  const key = normaliseCompany(contact.company);
  if (!key) return [];
  const today = dayKey(now);
  const at = iso(now);
  return contacts
    .filter((o) => o.status === 'paused' && normaliseCompany(o.company) === key)
    .map((o) => {
      const wasNew = o.pausedFrom === 'new' || !(o.step > 0);
      const next = wasNew ? null : (o.pausedNext && o.pausedNext > today ? o.pausedNext : today);
      const { pausedFrom, pausedNext, pausedBy, ...rest } = o; // eslint-disable-line no-unused-vars
      return {
        contact: { ...rest, status: wasNew ? 'new' : 'in_sequence', nextFollowUpAt: next },
        activities: [{ contactId: o.id, type: 'account_resumed', at }],
      };
    });
}

/* ---------- accounts ---------- */

const ACTIVE = ['new', 'in_sequence'];

/** One row per company: contacts, progress, next follow-up, latest research and activity. */
export function buildAccounts(contacts, activities, settings = DEFAULT_SETTINGS, now = new Date()) {
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const groups = new Map();
  for (const c of contacts) {
    const key = normaliseCompany(c.company) || '(no company)';
    if (!groups.has(key)) groups.set(key, { key, contacts: [], lastActivityAt: null, replies: 0, meetings: 0 });
    groups.get(key).contacts.push(c);
  }
  for (const a of activities) {
    const c = byId.get(a.contactId);
    if (!c) continue;
    const g = groups.get(normaliseCompany(c.company) || '(no company)');
    if (!g.lastActivityAt || a.at > g.lastActivityAt) g.lastActivityAt = a.at;
    if (a.type === 'reply') g.replies++;
    if (a.type === 'meeting') g.meetings++;
  }
  return [...groups.values()].map((g) => {
    const people = g.contacts.map((c) => ({ ...c, _score: scoreContact(c, settings) })).sort((x, y) => y._score.score - x._score.score);
    const counts = {};
    for (const c of people) counts[c.status] = (counts[c.status] || 0) + 1;
    const dues = people.filter((c) => c.status === 'in_sequence' && c.nextFollowUpAt).map((c) => c.nextFollowUpAt).sort();
    const research = people.map((c) => c.research).filter((r) => r && r.mode === 'web').sort((x, y) => String(y.at).localeCompare(String(x.at)))[0] || null;
    const names = people.map((c) => clean(c.company)).filter(Boolean);
    const inTalks = people.some(inConversation);
    const paused = (counts.paused || 0) > 0;
    const active = people.some((c) => ACTIVE.includes(c.status));
    return {
      key: g.key,
      name: names[0] || 'No company',
      industry: people.map((c) => clean(c.industry)).find(Boolean) || '',
      contacts: people,
      counts,
      emailsSent: people.reduce((n, c) => n + (c.step || 0), 0),
      replies: g.replies,
      meetings: g.meetings,
      nextFollowUpAt: dues[0] || null,
      dueNow: !!dues[0] && dues[0] <= dayKey(now),
      lastActivityAt: g.lastActivityAt,
      bestScore: people[0]?._score.score || 0,
      research,
      state: inTalks ? 'talking' : paused ? 'paused' : active ? 'active' : 'done',
    };
  });
}

/* ---------- campaigns ---------- */

/** One row per campaign (import batch): contacts, emailed, sent, replies, meetings, reply rate. */
export function campaignStats(contacts, activities) {
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const rows = new Map();
  const row = (name) => {
    if (!rows.has(name)) rows.set(name, { campaign: name, contacts: 0, emailed: 0, sent: 0, replied: new Set(), meetings: new Set(), createdAt: null, lastActivityAt: null });
    return rows.get(name);
  };
  for (const c of contacts) {
    const r = row(clean(c.campaign) || 'No campaign');
    r.contacts++;
    if ((c.step || 0) > 0) r.emailed++;
    if (!r.createdAt || String(c.createdAt) < r.createdAt) r.createdAt = String(c.createdAt);
  }
  for (const a of activities) {
    const c = byId.get(a.contactId);
    if (!c) continue;
    const r = row(clean(c.campaign) || 'No campaign');
    if (!r.lastActivityAt || a.at > r.lastActivityAt) r.lastActivityAt = a.at;
    if (isOutbound(a)) r.sent++;
    if (a.type === 'reply') r.replied.add(a.contactId);
    if (a.type === 'meeting') r.meetings.add(a.contactId);
  }
  return [...rows.values()]
    .map((r) => ({ ...r, replies: r.replied.size, meetings: r.meetings.size, replyRate: pct(r.replied.size, r.emailed), replied: undefined }))
    .sort((a, b) => String(b.lastActivityAt || b.createdAt).localeCompare(String(a.lastActivityAt || a.createdAt)));
}

/* ---------- account order ---------- */

/**
 * Keep each company's contacts together. The list arrives best-first; companies are
 * ordered by their best contact, and contacts inside a company keep their order.
 */
export function groupByAccount(list) {
  const groups = new Map();
  for (const c of list) {
    const key = normaliseCompany(c.company) || `#${c.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  return [...groups.values()].flat();
}

/* ---------- email formatting ---------- */

const escHtml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Plain-text email -> HTML in the chosen font (default Aptos 11pt). Blank lines make paragraphs. */
export function emailHtml(text, settings = DEFAULT_SETTINGS) {
  const font = clean(settings?.emailFont) || 'Aptos';
  const size = Number(settings?.emailFontSize) > 0 ? Number(settings.emailFontSize) : 11;
  const style = `font-family: ${escHtml(font)}, Calibri, Arial, sans-serif; font-size: ${size}pt; color: #000000;`;
  const paras = String(text || '').replace(/\r\n/g, '\n').trim().split(/\n{2,}/)
    .map((p) => `<p style="margin: 0 0 11pt 0;">${escHtml(p).replace(/\n/g, '<br>')}</p>`);
  return `<div style="${style}">${paras.join('')}</div>`;
}

/** Which mailbox sends in bulk: 'gmail' or 'outlook' (the default). */
export function sendVia(settings) {
  return settings?.sendVia === 'gmail' ? 'gmail' : 'outlook';
}
export const MAILBOX_NAMES = { outlook: 'Outlook', gmail: 'Gmail' };

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** UTF-8 text -> base64 (works the same in the browser and in Node). */
export function base64Utf8(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]
      + (b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)])
      + (c === undefined ? '=' : B64[c & 63]);
  }
  return out;
}
const wrap76 = (s) => s.match(/.{1,76}/g)?.join('\r\n') || '';
const oneLine = (s) => clean(s).replace(/[\r\n]+/g, ' ');
const headerText = (s) => { const t = oneLine(s); return /^[\x20-\x7e]*$/.test(t) ? t : `=?UTF-8?B?${base64Utf8(t)}?=`; };

/**
 * A complete email (RFC 5322) with a plain-text and an HTML part, for mail APIs that take a raw message (Gmail).
 * inReplyTo / references keep a follow-up inside the original thread.
 */
export function mimeMessage({ to, cc = [], subject = '', text = '', html = '', inReplyTo = '', references = '' }) {
  const addr = (list) => [].concat(list || []).map(normaliseEmail).filter(isValidEmail);
  const toList = addr(to);
  if (!toList.length) throw new Error('The email has no valid recipient.');
  const boundary = `oc_${base64Utf8(`${toList[0]}|${subject}`).replace(/[^A-Za-z0-9]/g, '').slice(0, 24)}_part`;
  const head = [
    `To: ${toList.join(', ')}`,
    addr(cc).length ? `Cc: ${addr(cc).join(', ')}` : '',
    `Subject: ${headerText(subject)}`,
    inReplyTo ? `In-Reply-To: ${oneLine(inReplyTo)}` : '',
    references || inReplyTo ? `References: ${oneLine(references || inReplyTo)}` : '',
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ].filter(Boolean);
  const part = (type, body) => [`--${boundary}`, `Content-Type: ${type}; charset="UTF-8"`, 'Content-Transfer-Encoding: base64', '', wrap76(base64Utf8(body))];
  return [...head, '', ...part('text/plain', String(text).replace(/\r?\n/g, '\r\n')), ...part('text/html', html), `--${boundary}--`, ''].join('\r\n');
}
/** base64 -> the URL-safe form Gmail wants for a raw message. */
export const base64Url = (text) => base64Utf8(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** "a@x.com; b@y.com, bad" -> ['a@x.com', 'b@y.com'] */
export function parseAddressList(text) {
  return [...new Set(String(text || '').split(/[;,\s]+/).map(normaliseEmail).filter(isValidEmail))];
}

/* ---------- inbound mail (replies, bounces, out-of-office) ---------- */

const AUTO_REPLY = /^(automatic reply|auto[- ]?reply|autoreply|out of (the )?office|ooo\b)/i;
const BOUNCE_SUBJECT = /^(undeliverable|undelivered|delivery has failed|delivery status notification|mail delivery (failed|subsystem)|returned mail|failure notice)/i;
const BOUNCE_FROM = /(postmaster|mailer-daemon|microsoftexchange|mail delivery)/i;
const DONE = ['replied', 'meeting', 'bounced', 'optout', 'suppressed'];

/**
 * Decide what an incoming message means for our contacts.
 * msg: { from, subject, bodyPreview, conversationId, receivedDateTime }
 * Returns { type: 'reply' | 'bounce' | 'auto', contact } or null when it is not about a contact.
 */
export function classifyInbound(msg, contacts) {
  const from = normaliseEmail(msg?.from);
  const subject = clean(msg?.subject);
  const text = `${subject} ${clean(msg?.bodyPreview)}`.toLowerCase();
  const emailed = contacts.filter((c) => (c.step || 0) > 0 && isValidEmail(c.email));

  if (BOUNCE_FROM.test(from) || BOUNCE_SUBJECT.test(subject)) {
    const contact = emailed.find((c) => text.includes(c.email)) || emailed.find((c) => c.outlookConversationId && c.outlookConversationId === msg?.conversationId);
    return contact && !DONE.includes(contact.status) ? { type: 'bounce', contact } : null;
  }
  const contact = emailed.find((c) => c.outlookConversationId && c.outlookConversationId === msg?.conversationId) || emailed.find((c) => c.email === from);
  if (!contact) return null;
  if (AUTO_REPLY.test(subject) || /out of (the )?office/.test(text)) return { type: 'auto', contact };
  if (DONE.includes(contact.status)) return null;
  if (contact.lastSentAt && msg?.receivedDateTime && msg.receivedDateTime < contact.lastSentAt) return null;
  return { type: 'reply', contact };
}

/** A reply found in the mailbox (Outlook or Gmail): stop the sequence, mark it for the user to classify. */
export function applyDetectedReply(contact, msg, now = new Date(), via = 'outlook') {
  const r = applyReply(contact, 'neutral', now);
  r.contact = { ...r.contact, replyNeedsReview: true };
  r.activities[0] = { ...r.activities[0], via, preview: clean(msg?.bodyPreview).slice(0, 300) };
  return r;
}

/* ---------- clipped pages (browser extension) ---------- */

export const CLIP_TEXT_LIMIT = 15000;
export const CLIPS_PER_CONTACT = 10;

/** "https://www.acme.co.in/careers" -> "acme.co.in" */
export function siteDomain(url) {
  return sourceDomain(url);
}
const FREE_MAIL = new Set(['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'proton.me', 'protonmail.com', 'rediffmail.com', 'aol.com']);
const emailDomain = (e) => (normaliseEmail(e).split('@')[1] || '');
// Names shared by many unrelated sites or mailboxes: never treat these as one company.
const GENERIC_STEMS = new Set(['example', 'google', 'microsoft', 'onmicrosoft', 'outlook', 'office', 'linkedin', 'github', 'wordpress', 'blogspot', 'medium', 'substack', 'notion', 'zoho', 'yahoo', 'mail', 'amazonaws', 'cloudfront', 'herokuapp', 'vercel', 'netlify', 'onrender', 'wixsite', 'squarespace', 'webflow', 'myshopify', 'gov', 'nic']);
// "acme.co.in" -> "acme", "careers.acme.com" -> "acme"
const domainStem = (d) => {
  const parts = String(d || '').toLowerCase().split('.').filter(Boolean);
  if (parts.length < 2) return parts[0] || '';
  const tail2 = parts.slice(-2).join('.');
  const twoPartTld = /^(co|com|org|net|gov|ac)\.[a-z]{2}$/.test(tail2);
  return parts[parts.length - (twoPartTld ? 3 : 2)] || '';
};

/**
 * Which contacts a clipped page is about, best first.
 * clip: { url, title, text, profile?: { name, headline, company } }
 * Returns [{ contact, reason, strength }] (strength 3 = same LinkedIn profile, 2 = same company website, 1 = company named on the page).
 */
export function matchClip(clip, contacts) {
  const out = new Map();
  const add = (c, reason, strength) => { const prev = out.get(c.id); if (!prev || prev.strength < strength) out.set(c.id, { contact: c, reason, strength }); };
  const slug = linkedinSlug(clip?.url);
  const domain = siteDomain(clip?.url);
  const stem = domainStem(domain);
  const pageText = `${clean(clip?.title)} ${clean(clip?.profile?.headline)} ${clean(clip?.profile?.company)}`.toLowerCase();
  const pageNorm = ` ${normaliseCompany(pageText)} `;
  for (const c of contacts) {
    if (slug && linkedinSlug(c.linkedin) === slug) { add(c, 'Same LinkedIn profile', 3); continue; }
    const ed = emailDomain(c.email);
    if (domain && ed && !FREE_MAIL.has(ed) && (domain === ed || domain.endsWith(`.${ed}`) || (stem && stem.length >= 3 && !GENERIC_STEMS.has(stem) && domainStem(ed) === stem))) { add(c, 'Same company website', 2); continue; }
    const key = normaliseCompany(c.company);
    // Pages often drop the last word ("Lumen Ridge" for "Lumen Ridge Payments"); try that too when what is left is still distinctive.
    const words = key.split(' ').filter(Boolean);
    const keys = [key];
    if (words.length >= 3) keys.push(words.slice(0, -1).join(' '));
    else if (words.length === 2 && words[0].length >= 6) keys.push(words[0]);
    if (key && key.length >= 3 && keys.some((k) => pageNorm.includes(` ${k} `))) add(c, 'Company named on the page', 1);
  }
  return [...out.values()].sort((a, b) => b.strength - a.strength || fullName(a.contact).localeCompare(fullName(b.contact)));
}

/** From a LinkedIn profile's name and headline, a new contact's fields. "VP Talent at Acme" -> title + company. */
export function contactFromProfile(clip) {
  const name = clean(clip?.profile?.name) || clean(clip?.title).split(/[|–-]/)[0];
  const parts = clean(name).split(/\s+/).filter(Boolean);
  const headline = clean(clip?.profile?.headline);
  let title = headline;
  let company = clean(clip?.profile?.company);
  const at = headline.match(/^(.*?)\s+(?:at|@)\s+(.+)$/i);
  if (at) { title = clean(at[1]); if (!company) company = clean(at[2].split(/[|,·]/)[0]); }
  return {
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' '),
    title: title.slice(0, 120),
    company: company.slice(0, 120),
    linkedin: linkedinSlug(clip?.url) ? clean(clip.url).split('?')[0] : '',
  };
}

/** Keep a clipped page on the contact (newest first, capped), and log it. */
export function applyClip(contact, clip, now = new Date()) {
  const at = iso(now);
  const entry = {
    id: `${Date.parse(at)}-${Math.random().toString(36).slice(2, 7)}`,
    url: clean(clip?.url).slice(0, 1000),
    title: clean(clip?.title).slice(0, 300),
    text: String(clip?.text || '').slice(0, CLIP_TEXT_LIMIT),
    kind: ['linkedin-profile', 'linkedin-post', 'web'].includes(clip?.kind) ? clip.kind : 'web',
    at,
    used: false,
  };
  const clips = [entry, ...(contact.clips || []).filter((c) => c.url !== entry.url)].slice(0, CLIPS_PER_CONTACT);
  return ok({ ...contact, clips }, [{ contactId: contact.id, type: 'clipped', url: entry.url, title: entry.title, at }]);
}

/** Mark a clip as turned into research, or remove it. */
export function applyClipDone(contact, clipId, remove = false) {
  const clips = (contact.clips || [])
    .filter((c) => !(remove && c.id === clipId))
    .map((c) => (c.id === clipId ? { ...c, used: true } : c));
  return ok({ ...contact, clips }, []);
}

/** The text sent to the AI for a clipped page, with its source so facts can cite it. */
export function clipForResearch(clip) {
  return `Source URL: ${clean(clip?.url)}\nPage title: ${clean(clip?.title)}\n\n${String(clip?.text || '')}`;
}
