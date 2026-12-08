// Run with: npm test   (plain Node, no test framework)
import assert from 'node:assert/strict';
import * as L from '../src/lib/logic.js';
import * as AI from '../src/lib/ai.js';

let passed = 0;
const failures = [];
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const section = (name) => queue.push([null, name]);

const settings = { ...L.DEFAULT_SETTINGS, senderName: 'Sam Rao', managerEmail: 'Boss@TalentiFi.example.com' };
// Thursday 12 Nov 2026, 10:00 local time.
const THU = new Date(2026, 10, 12, 10, 0, 0);
let nextId = 1;
const mk = (over = {}) => ({ id: nextId++, ...L.newContact({ firstName: 'Asha', lastName: 'Rao', title: 'Head of Talent Acquisition', company: 'Acme Fintech Pvt Ltd', email: `asha${nextId}@acme.example.com`, industry: 'Fintech', ...over }, THU), ...(over._state || {}) });
const draft = (over = {}) => ({ subject: 'A question on niche hiring', body: 'Hello there', angle: 'Hard-to-fill roles', cc: '', ...over });

section('CC rules');
test('manager is CC\'d on first-touch only', () => {
  assert.equal(L.defaultCc('first', settings), 'boss@talentifi.example.com');
  assert.equal(L.defaultCc('followup', settings), '');
  assert.equal(L.defaultCc('reply', settings), '');
});
test('no manager email means no CC', () => {
  assert.equal(L.defaultCc('first', { ...settings, managerEmail: '' }), '');
});
test('CC is editable: the sent activity stores whatever CC the user left', () => {
  const r = L.applySent(mk(), draft({ kind: 'first', cc: 'someone.else@example.com' }), settings, THU, 0);
  assert.equal(r.activities[0].cc, 'someone.else@example.com');
  const r2 = L.applySent(mk(), draft({ kind: 'first', cc: '' }), settings, THU, 0);
  assert.equal(r2.activities[0].cc, '');
});

section('First-touch guard');
test('first send: step 1, in sequence, activity stored', () => {
  const r = L.applySent(mk(), draft({ kind: 'first' }), settings, THU, 0);
  assert.equal(r.ok, true);
  assert.equal(r.contact.step, 1);
  assert.equal(r.contact.status, 'in_sequence');
  assert.equal(r.contact.firstSubject, 'A question on niche hiring');
  assert.equal(r.activities.length, 1);
  assert.equal(r.activities[0].type, 'email_sent');
  assert.equal(r.activities[0].kind, 'first');
});
test('a contact can never get a second first-touch email', () => {
  const first = L.applySent(mk(), draft({ kind: 'first' }), settings, THU, 0);
  const again = L.applySent(first.contact, draft({ kind: 'first' }), settings, THU, 1);
  assert.equal(again.ok, false);
  assert.match(again.reason, /already got a first email/);
  assert.equal(L.nextEmailKind(first.contact), 'followup');
  // Without an explicit kind, the next send is recorded as a follow-up, never a first.
  const next = L.applySent(first.contact, draft(), settings, THU, 1);
  assert.equal(next.activities[0].kind, 'followup');
});
test('no first-touch for any status other than new', () => {
  for (const status of ['in_sequence', 'replied', 'meeting', 'no_response', 'bounced', 'optout', 'suppressed']) {
    const c = mk({ _state: { status, step: 1 } });
    assert.equal(L.applySent(c, draft({ kind: 'first' }), settings, THU, 0).ok, false, status);
    assert.notEqual(L.nextEmailKind(c), 'first', status);
  }
});
test('re-opening an emailed contact gives a follow-up, not a new first email', () => {
  const sent = L.applySent(mk(), draft({ kind: 'first' }), settings, THU, 0).contact;
  const bounced = L.applyBounce(sent, THU).contact;
  const reopened = L.applyReopen(bounced, THU).contact;
  assert.equal(L.nextEmailKind(reopened), 'followup');
  assert.equal(L.applyReopen(mk(), THU).contact.status, 'new');
});
test('first-touch needs a valid email', () => {
  const c = mk({ email: '' });
  assert.equal(L.nextEmailKind(c), null);
  assert.equal(L.applySent(c, draft({ kind: 'first' }), settings, THU, 0).ok, false);
});

section('Stopping follow-ups');
test('replied / meeting / bounced / optout / suppressed never get follow-ups', () => {
  for (const status of L.NO_FOLLOWUP_STATUSES) {
    const c = mk({ _state: { status, step: 1, nextFollowUpAt: '2026-11-01' } });
    assert.equal(L.canFollowUp(c), false, status);
    assert.equal(L.applySent(c, draft(), settings, THU, 0).ok, false, status);
    const q = L.buildQueues([c], [], settings, THU);
    assert.equal(q.followups.length, 0, status);
  }
  assert.deepEqual([...L.NO_FOLLOWUP_STATUSES].sort(), ['bounced', 'meeting', 'optout', 'paused', 'replied', 'suppressed']);
});
test('each outcome clears the scheduled follow-up and logs an activity', () => {
  const sent = L.applySent(mk(), draft({ kind: 'first' }), settings, THU, 0).contact;
  const cases = [
    [L.applyReply(sent, 'positive', THU), 'replied', 'reply'],
    [L.applyMeeting(sent, THU), 'meeting', 'meeting'],
    [L.applyBounce(sent, THU), 'bounced', 'bounce'],
    [L.applyOptOut(sent, THU), 'optout', 'optout'],
    [L.applySuppress(sent, THU), 'suppressed', 'suppressed'],
  ];
  for (const [r, status, type] of cases) {
    assert.equal(r.contact.status, status);
    assert.equal(r.contact.nextFollowUpAt, null);
    assert.equal(r.activities[0].type, type);
    assert.equal(r.activities[0].contactId, sent.id);
    assert.equal(L.canFollowUp(r.contact), false);
  }
  assert.equal(L.applyReply(sent, 'negative', THU).activities[0].sentiment, 'negative');
});
test('LinkedIn request is stored as an activity', () => {
  const r = L.applyLinkedInRequest(mk(), 'Hi Asha', THU);
  assert.equal(r.contact.linkedinStatus, 'requested');
  assert.equal(r.activities[0].type, 'linkedin_request');
  assert.equal(r.activities[0].note, 'Hi Asha');
});

section('Schedule');
test('gaps parse from text', () => {
  assert.deepEqual(L.parseGaps('3, 5, 7'), [3, 5, 7]);
  assert.deepEqual(L.parseGaps(' 2;4  x, 0, 6 '), [2, 4, 6]);
  assert.deepEqual(L.parseGaps(''), []);
});
test('weekends move to Monday', () => {
  // Thu 12 Nov + 3 = Sun 15 Nov -> Mon 16 Nov
  assert.equal(L.nextFollowUpDate(THU, 3, true), '2026-11-16');
  // Thu + 2 = Sat 14 Nov -> Mon 16 Nov
  assert.equal(L.nextFollowUpDate(THU, 2, true), '2026-11-16');
  // Thu + 5 = Tue 17 Nov (unchanged)
  assert.equal(L.nextFollowUpDate(THU, 5, true), '2026-11-17');
  // Weekend skipping off
  assert.equal(L.nextFollowUpDate(THU, 3, false), '2026-11-15');
});
test('full sequence: step += 1 each send, then no_response after the last gap', () => {
  let c = mk();
  let r = L.applySent(c, draft({ kind: 'first' }), settings, THU, 0);
  assert.equal(r.contact.step, 1);
  assert.equal(r.contact.nextFollowUpAt, '2026-11-16'); // +3 -> Sunday -> Monday
  const MON = new Date(2026, 10, 16, 9);
  r = L.applySent(r.contact, draft({ subject: '' }), settings, MON, 0);
  assert.equal(r.contact.step, 2);
  assert.equal(r.contact.status, 'in_sequence');
  assert.equal(r.contact.nextFollowUpAt, '2026-11-23'); // Mon + 5 = Sat -> Mon
  assert.equal(r.activities[0].kind, 'followup');
  assert.equal(r.activities[0].subject, 'Re: A question on niche hiring');
  r = L.applySent(r.contact, draft({ subject: '' }), settings, new Date(2026, 10, 23, 9), 0);
  assert.equal(r.contact.step, 3);
  assert.equal(r.contact.nextFollowUpAt, '2026-11-30'); // Mon + 7
  r = L.applySent(r.contact, draft({ subject: '' }), settings, new Date(2026, 10, 30, 9), 0);
  assert.equal(r.contact.step, 4);
  assert.equal(r.contact.status, 'no_response');
  assert.equal(r.contact.nextFollowUpAt, null);
  // Nothing more can be sent.
  assert.equal(L.applySent(r.contact, draft(), settings, new Date(2026, 11, 7, 9), 0).ok, false);
});

section('Thread and angles');
test('follow-up subject keeps the thread', () => {
  assert.equal(L.followUpSubject('Niche hiring at Acme'), 'Re: Niche hiring at Acme');
  assert.equal(L.followUpSubject('Re: RE: Niche hiring at Acme'), 'Re: Niche hiring at Acme');
});
test('template follow-ups use a new angle at every step and stay in thread', () => {
  const c = mk({ _state: { firstSubject: 'Niche hiring at Acme', step: 1, status: 'in_sequence' } });
  const drafts = [1, 2, 3, 4].map((step) => AI.templateDraft({ contact: c, kind: 'followup', step }));
  assert.equal(new Set(drafts.map((d) => d.angle)).size, 4);
  assert.equal(new Set(drafts.map((d) => d.body)).size, 4);
  for (const d of drafts) {
    assert.equal(d.subject, 'Re: Niche hiring at Acme');
    const w = L.wordCount(d.body);
    assert.ok(w >= 45 && w <= 90, `follow-up is ${w} words`);
    assert.match(d.body, /15-20 minute/);
  }
});
test('template first emails: 90-140 words, short subject, one CTA, flagged low evidence', () => {
  const titles = ['Head of Talent Acquisition', 'VP Engineering', 'Co-Founder & CEO'];
  const buckets = new Set();
  for (const title of titles) {
    const c = mk({ title });
    buckets.add(AI.roleBucket(c));
    const d = AI.templateDraft({ contact: c, kind: 'first' });
    const w = L.wordCount(d.body);
    assert.ok(w >= 90 && w <= 140, `${title}: ${w} words`);
    assert.ok(L.wordCount(d.subject) < 8, d.subject);
    assert.equal(d.lowEvidence, true);
    assert.equal((d.body.match(/15-20 minute/g) || []).length, 1);
    assert.ok(d.angle);
  }
  assert.equal(buckets.size, 3);
});
test('signature is appended once', () => {
  const s = { ...settings, signature: 'Sam Rao\nTalentiFi-X' };
  const once = AI.appendSignature('Hello', s);
  assert.equal(once, 'Hello\n\nSam Rao\nTalentiFi-X');
  assert.equal(AI.appendSignature(once, s), once);
  assert.equal(AI.signatureOf({ senderName: 'Sam', senderTitle: 'BDM', senderCompany: 'TalentiFi-X', signature: '' }), 'Sam\nBDM\nTalentiFi-X');
});
test('LinkedIn template note fits in 280 characters', () => {
  const note = AI.templateLinkedInNote(mk({ company: 'A Very Long Company Name That Goes On And On And On Forever Pvt Ltd' }));
  assert.ok(note.length <= 280);
  assert.ok(AI.templateLinkedInNote(mk()).includes('at Acme Fintech.'));
  assert.equal(AI.spokenCompany('Acme Fintech Pvt. Ltd.'), 'Acme Fintech');
  assert.equal(AI.spokenCompany('Ironfern Cloud Inc'), 'Ironfern Cloud');
  assert.equal(AI.spokenCompany('Bluekite Bank'), 'Bluekite Bank');
});
test('prompts carry the rules, the pitch, the notes and the thread', () => {
  const sys = AI.buildSystemPrompt({ ...settings, pitch: 'PITCH-TEXT' });
  assert.match(sys, /PITCH-TEXT/);
  assert.match(sys, /NEVER invent/);
  assert.match(sys, /low_evidence/);
  const c = mk({ notes: 'Hiring 12 engineers' });
  assert.match(AI.buildUserPrompt({ contact: c, kind: 'first' }), /Hiring 12 engineers/);
  assert.match(AI.buildUserPrompt({ contact: c, kind: 'first' }), /90-140 words/);
  const fu = AI.buildUserPrompt({ contact: c, kind: 'followup', step: 2, thread: [{ kind: 'first', subject: 'S1', body: 'B1', angle: 'A1' }] });
  assert.match(fu, /45-90 words/);
  assert.match(fu, /B1/);
  assert.match(fu, /Niche and leadership talent quality/);
  assert.match(AI.buildUserPrompt({ contact: c, kind: 'linkedin' }), /280 characters/);
});

section('AI parsing and errors');
test('robust JSON parsing', () => {
  assert.equal(AI.parseAiJson('{"subject":"Hi","body":"B"}').subject, 'Hi');
  assert.equal(AI.parseAiJson('```json\n{"subject":"Hi"}\n```').subject, 'Hi');
  assert.equal(AI.parseAiJson('Sure! Here it is:\n{"subject":"Hi","body":"x"}\nHope it helps').subject, 'Hi');
  assert.equal(AI.parseAiJson('{"subject":"Hi","body":"line one\nline two",}').body, 'line one\nline two');
  assert.throws(() => AI.parseAiJson('no json here'), /expected format/);
  const d = AI.normaliseDraft({ subject: ' Hi \n there ', body: 'a\\nb', evidence_used: 'one', low_evidence: 'true' });
  assert.deepEqual(d, { subject: 'Hi there', body: 'a\nb', angle: '', evidenceUsed: ['one'], lowEvidence: true });
});
test('friendly errors for 401 / 403 / 429 / 404', () => {
  assert.match(AI.friendlyError(401, 'groq'), /API key/);
  assert.match(AI.friendlyError(403, 'gemini'), /API key/);
  assert.match(AI.friendlyError(429, 'gemini'), /rate limit/i);
  assert.match(AI.friendlyError(404, 'anthropic'), /model/);
  assert.match(AI.friendlyError(400, 'gemini', 'API key not valid'), /API key/);
  // A free Gemini key cannot search the web: say so instead of "wait a minute".
  const web = AI.friendlyError(429, 'gemini', '', { webSearch: true });
  assert.match(web, /not included on a free Gemini key/);
  assert.match(web, /Paste from LinkedIn/);
  assert.match(AI.friendlyError(429, 'openai', '', { webSearch: true }), /rate limit/i);
  // Google words the free-key refusal as a quota and billing error: it must still read as "no web search", never "no credit".
  const quota = 'You exceeded your current quota, please check your plan and billing details.';
  const webQuota = AI.friendlyError(429, 'gemini', quota, { webSearch: true });
  assert.match(webQuota, /not included on a free Gemini key/);
  assert.ok(!/no API credit|switch to Google Gemini/.test(webQuota));
  const draftQuota = AI.friendlyError(429, 'gemini', quota);
  assert.match(draftQuota, /free limit is used up/);
  assert.ok(!/no API credit|switch to Google Gemini/.test(draftQuota));
  // A paid provider with no money is told so, and is not told to wait.
  const broke = AI.friendlyError(429, 'openai', 'You have no credits remaining. Add credits to continue using the API');
  assert.match(broke, /no API credit/);
  assert.ok(!/rate limit/i.test(broke));
});
test('AI email layout: greeting on its own line, short paragraphs', () => {
  const c = { firstName: 'Meera' };
  const block = 'As a CHRO, scaling teams is a focus. Your SME lending expansion and 14 open roles point to a hiring push. Sourcing for risk roles stretches teams thin. TalentiFi-X handles precise hiring for mid-senior roles. Would a 15-20 minute call this week help?';
  const out = AI.formatEmailBody(block, c);
  assert.ok(out.startsWith('Hi Meera,\n\nAs a CHRO'));
  assert.equal(out.split('\n\n').length, 4); // greeting + 3 paragraphs
  assert.ok(out.endsWith('Would a 15-20 minute call this week help?'));
  assert.equal(out.replace(/^Hi Meera,\n\n/, '').replace(/\n\n/g, ' '), block); // no words lost
  // An existing greeting is kept, not doubled, and moved to its own line.
  assert.equal(AI.formatEmailBody('Hi Meera, I saw the news. Shall we talk?', c), 'Hi Meera,\n\nI saw the news. Shall we talk?');
  assert.equal(AI.formatEmailBody('Hello Meera\nOne line.\nTwo line.', c), 'Hello Meera,\n\nOne line.\n\nTwo line.');
  // A well-formed body is left alone; a body starting with "Hiring" is not mistaken for a greeting.
  const good = 'Hi Meera,\n\nFirst paragraph.\n\nSecond paragraph.';
  assert.equal(AI.formatEmailBody(good, c), good);
  assert.ok(AI.formatEmailBody('Hiring is hard.', {}).startsWith('Hi there,\n\nHiring is hard.'));
  assert.equal(AI.formatEmailBody('', c), '');
});
test('provider defaults and pacing', () => {
  assert.equal(AI.providerOf({}), 'templates');
  assert.equal(AI.modelOf({ aiProvider: 'gemini' }), 'gemini-3.5-flash-lite');
  assert.equal(AI.modelOf({ aiProvider: 'groq' }), 'openai/gpt-oss-120b');
  assert.equal(AI.modelOf({ aiProvider: 'groq', aiModel: 'custom' }), 'custom');
  assert.equal(AI.paceMs({ aiProvider: 'templates' }), 0);
  assert.ok(AI.paceMs({ aiProvider: 'gemini' }) >= 4000);
});

section('Daily cap');
test('sends today counts first emails and follow-ups on the local day only', () => {
  const acts = [
    { type: 'email_sent', kind: 'first', at: THU.toISOString() },
    { type: 'email_sent', kind: 'followup', at: THU.toISOString() },
    { type: 'email_sent', kind: 'reply', at: THU.toISOString() },
    { type: 'email_sent', kind: 'first', at: new Date(2026, 10, 11, 23).toISOString() },
    { type: 'reply', at: THU.toISOString() },
  ];
  assert.equal(L.sendsToday(acts, THU), 2);
});
test('cap blocks sending and limits the first-email queue', () => {
  const s = { ...settings, dailyCap: 2 };
  assert.equal(L.applySent(mk(), draft({ kind: 'first' }), s, THU, 2).ok, false);
  assert.match(L.applySent(mk(), draft({ kind: 'first' }), s, THU, 2).reason, /cap/i);
  assert.equal(L.applySent(mk(), draft({ kind: 'first' }), s, THU, 1).ok, true);
  const contacts = [mk(), mk(), mk(), mk()];
  const oneSent = [{ type: 'email_sent', kind: 'first', contactId: 999, at: THU.toISOString() }];
  const q = L.buildQueues(contacts, oneSent, s, THU);
  assert.equal(q.first.length, 1);
  assert.equal(q.firstEligible, 4);
  assert.equal(q.remaining, 1);
  assert.equal(L.buildQueues(contacts, [...oneSent, ...oneSent], s, THU).first.length, 0);
});

section('Today queues');
test('first emails: new + valid email, best score first', () => {
  const hot = mk({ title: 'Chief Human Resources Officer', notes: 'They are hiring 20 engineers this quarter across teams.' });
  const cold = mk({ title: 'Analyst', industry: 'Logistics', company: 'Boxes' });
  const noEmail = mk({ email: '', linkedin: 'https://linkedin.com/in/no-email' });
  const sent = mk({ _state: { status: 'in_sequence', step: 1, nextFollowUpAt: '2026-11-20' } });
  const q = L.buildQueues([cold, hot, noEmail, sent], [], settings, THU);
  assert.deepEqual(q.first.map((c) => c.id), [hot.id, cold.id]);
});
test('follow-ups due: today or overdue only', () => {
  const due = mk({ _state: { status: 'in_sequence', step: 1, nextFollowUpAt: '2026-11-12' } });
  const overdue = mk({ _state: { status: 'in_sequence', step: 2, nextFollowUpAt: '2026-11-09' } });
  const later = mk({ _state: { status: 'in_sequence', step: 1, nextFollowUpAt: '2026-11-13' } });
  const q = L.buildQueues([due, overdue, later], [], settings, THU);
  assert.deepEqual(q.followups.map((c) => c.id), [overdue.id, due.id]);
});
test('LinkedIn: no email, bounced, or 2+ unanswered emails, with a profile URL', () => {
  const li = 'https://www.linkedin.com/in/someone';
  const noEmail = mk({ email: '', linkedin: li + '1' });
  const bounced = mk({ linkedin: li + '2', _state: { status: 'bounced', step: 1 } });
  const twoSent = mk({ linkedin: li + '3', _state: { status: 'in_sequence', step: 2, nextFollowUpAt: '2026-11-20' } });
  const oneSent = mk({ linkedin: li + '4', _state: { status: 'in_sequence', step: 1 } });
  const noUrl = mk({ email: '' });
  const requested = mk({ email: '', linkedin: li + '5', _state: { linkedinStatus: 'requested' } });
  const replied = mk({ linkedin: li + '6', _state: { status: 'replied', step: 2, replySentiment: 'positive' } });
  const q = L.buildQueues([noEmail, bounced, twoSent, oneSent, noUrl, requested, replied], [], settings, THU);
  assert.deepEqual(q.linkedin.map((c) => c.id).sort(), [noEmail.id, bounced.id, twoSent.id].sort());
});
test('replies: replied and not negative', () => {
  const pos = mk({ _state: { status: 'replied', replySentiment: 'positive', step: 1 } });
  const neu = mk({ _state: { status: 'replied', replySentiment: 'neutral', step: 1 } });
  const neg = mk({ _state: { status: 'replied', replySentiment: 'negative', step: 1 } });
  const q = L.buildQueues([pos, neu, neg], [], settings, THU);
  assert.deepEqual(q.replies.map((c) => c.id).sort(), [pos.id, neu.id].sort());
});
test('skip today hides a contact until tomorrow', () => {
  const c = L.applySkip(mk(), THU).contact;
  assert.equal(L.buildQueues([c], [], settings, THU).first.length, 0);
  assert.equal(L.buildQueues([c], [], settings, new Date(2026, 10, 13, 9)).first.length, 1);
});
test('same-company conversation warning', () => {
  const talking = mk({ firstName: 'Ravi', company: 'Acme Fintech Limited', _state: { status: 'replied', replySentiment: 'positive' } });
  const said_no = mk({ firstName: 'Nina', company: 'Acme Fintech', _state: { status: 'replied', replySentiment: 'negative' } });
  const target = mk({ firstName: 'Zoya', company: 'ACME Fintech Pvt. Ltd.' });
  const other = mk({ company: 'Other Co' });
  assert.deepEqual(L.companyConversations(target, [talking, said_no, target, other]).map((c) => c.id), [talking.id]);
  assert.equal(L.companyConversations(other, [talking, target, other]).length, 0);
});

section('Import, mapping and duplicates');
const APOLLO = ['First Name', 'Last Name', 'Title', 'Company', 'Company Name for Emails', 'Email', 'Person Linkedin Url', 'Company Linkedin Url', 'Industry', 'City'];
test('auto-maps Apollo headers', () => {
  assert.deepEqual(L.autoMapColumns(APOLLO), {
    firstName: 'First Name', lastName: 'Last Name', fullName: '', title: 'Title', company: 'Company',
    email: 'Email', linkedin: 'Person Linkedin Url', industry: 'Industry', city: 'City', phone: '', notes: '',
  });
});
test('auto-maps the daily data set: company, POC, title, LinkedIn, email, contact, remarks', () => {
  const headers = ['Company Name', 'POC Name', 'POC Title', 'LinkedIn', 'Email', 'Contact', 'Remarks'];
  const m = L.autoMapColumns(headers);
  assert.deepEqual([m.company, m.fullName, m.title, m.linkedin, m.email, m.phone, m.notes], headers);
  const { toAdd } = L.importRows([{ 'Company Name': 'Acme Bank', 'POC Name': 'Asha Rao', 'POC Title': 'CHRO', LinkedIn: 'https://linkedin.com/in/asha', Email: 'asha@acme.example.com', Contact: '+91 98200 00000', Remarks: 'Opening a Pune tech centre' }], m, [], 'Day 1', THU);
  assert.equal(toAdd[0].firstName, 'Asha');
  assert.equal(toAdd[0].phone, '+91 98200 00000');
  assert.equal(toAdd[0].notes, 'Opening a Pune tech centre');
  assert.ok(L.contactsToCsv(toAdd).includes('+91 98200 00000'));
});
test('auto-maps other common headers', () => {
  const m = L.autoMapColumns(['Full Name', 'Designation', 'Organization', 'E-mail Address', 'LinkedIn', 'Sector', 'Location', 'Notes']);
  assert.equal(m.fullName, 'Full Name');
  assert.equal(m.title, 'Designation');
  assert.equal(m.company, 'Organization');
  assert.equal(m.email, 'E-mail Address');
  assert.equal(m.linkedin, 'LinkedIn');
  assert.equal(m.industry, 'Sector');
  assert.equal(m.city, 'Location');
  assert.equal(m.notes, 'Notes');
});
test('email validation', () => {
  for (const e of ['a@b.co', 'First.Last+tag@sub.example.com']) assert.equal(L.isValidEmail(e), true, e);
  for (const e of ['', 'a@b', 'a b@c.com', 'a@@b.com', 'a..b@c.com', 'nope']) assert.equal(L.isValidEmail(e), false, e);
});
test('normalisers', () => {
  assert.equal(L.linkedinSlug('https://www.linkedin.com/in/Asha-Rao-123/?utm=1'), 'asha-rao-123');
  assert.equal(L.linkedinSlug('linkedin.com/in/asha-rao-123'), 'asha-rao-123');
  assert.equal(L.linkedinSlug('https://www.linkedin.com/company/acme'), '');
  assert.equal(L.normaliseCompany('Acme Technologies Pvt. Ltd.'), 'acme');
  assert.equal(L.normaliseCompany('ACME, Inc'), 'acme');
  assert.equal(L.normaliseCompany('Tech Solutions'), 'tech solutions');
});
test('duplicates match by email, LinkedIn slug, or name + company', () => {
  const existing = [{ id: 1, ...L.newContact({ firstName: 'Asha', lastName: 'Rao', company: 'Acme Technologies Pvt Ltd', email: 'asha@acme.example.com', linkedin: 'https://linkedin.com/in/asha-rao' }) }];
  assert.ok(L.findDuplicate(L.newContact({ email: 'ASHA@acme.example.com ' }), existing));
  assert.ok(L.findDuplicate(L.newContact({ email: 'other@x.example.com', linkedin: 'https://www.linkedin.com/in/Asha-Rao/' }), existing));
  assert.ok(L.findDuplicate(L.newContact({ firstName: 'asha', lastName: 'RAO', company: 'Acme Inc', email: 'new@x.example.com' }), existing));
  assert.equal(L.findDuplicate(L.newContact({ firstName: 'Asha', lastName: 'Rao', company: 'Zenith', email: 'a@z.example.com' }), existing), null);
});
test('import report: added, duplicates, invalid, LinkedIn-only, skipped', () => {
  const existing = [{ id: 1, ...L.newContact({ firstName: 'Old', lastName: 'One', company: 'Acme', email: 'old@acme.example.com' }) }];
  const row = (fn, ln, co, em, li = '') => ({ 'First Name': fn, 'Last Name': ln, Title: 'Head of HR', Company: co, Email: em, 'Person Linkedin Url': li, Industry: 'Fintech', City: 'Pune' });
  const rows = [
    row('New', 'Person', 'Beta', 'new@beta.example.com'),            // added
    row('Old', 'One', 'Acme', 'OLD@acme.example.com'),               // dup in DB (email)
    row('Old', 'One', 'Acme Pvt Ltd', 'different@acme.example.com'), // dup in DB (name + company)
    row('New', 'Person', 'Beta Ltd', 'np@beta.example.com'),         // dup in file (name + company)
    row('Bad', 'Email', 'Gamma', 'not-an-email'),                    // invalid, dropped
    row('Bad', 'ButLinked', 'Delta', 'oops@', 'https://linkedin.com/in/bad-butlinked'), // invalid, kept LinkedIn-only
    row('Only', 'Linked', 'Eps', '', 'https://linkedin.com/in/only-linked'),            // LinkedIn-only
    row('No', 'Contact', 'Zeta', ''),                                // skipped: no email, no LinkedIn
    row('', '', '', ''),                                             // skipped: empty
  ];
  const { toAdd, report } = L.importRows(rows, L.autoMapColumns(Object.keys(rows[0])), existing, 'Nov list', THU);
  assert.deepEqual(report, { total: 9, added: 3, dupDb: 2, dupFile: 1, invalidEmail: 2, linkedinOnly: 2, skipped: 2 });
  assert.equal(toAdd.length, 3);
  assert.equal(toAdd[0].campaign, 'Nov list');
  assert.equal(toAdd[0].status, 'new');
  assert.equal(toAdd[1].email, '');
});
test('full name column is split', () => {
  const f = L.rowToFields({ Name: 'Asha Devi Rao' }, { fullName: 'Name' });
  assert.equal(f.firstName, 'Asha');
  assert.equal(f.lastName, 'Devi Rao');
});
test('example contacts: 10 fictional, example.com emails, one LinkedIn-only', () => {
  assert.equal(L.EXAMPLE_CONTACTS.length, 10);
  const withEmail = L.EXAMPLE_CONTACTS.filter((c) => c.email);
  assert.equal(withEmail.length, 9);
  for (const c of withEmail) assert.match(c.email, /example\.com$/);
  const { report } = L.importRows(L.EXAMPLE_CONTACTS.map((c) => ({ ...c })), Object.fromEntries(L.IMPORT_FIELDS.map(([f]) => [f, f === 'fullName' ? '' : f])), [], 'x', THU);
  assert.equal(report.added, 10);
  assert.equal(report.linkedinOnly, 1);
});
test('added activities include "researched" when notes exist', () => {
  assert.deepEqual(L.addedActivities({ id: 5, notes: '' }, THU).map((a) => a.type), ['added']);
  assert.deepEqual(L.addedActivities({ id: 5, notes: 'x' }, THU).map((a) => a.type), ['added', 'researched']);
  assert.equal(L.applyEdit(mk(), { notes: 'New note' }, THU).activities[0].type, 'researched');
  assert.equal(L.applyEdit(mk({ notes: 'had' }), { notes: 'changed' }, THU).activities.length, 0);
});

section('Scoring');
test('tiers: Hot >= 70, Warm 45-69, Cold below', () => {
  assert.equal(L.tierFor(70), 'hot');
  assert.equal(L.tierFor(69), 'warm');
  assert.equal(L.tierFor(45), 'warm');
  assert.equal(L.tierFor(44), 'cold');
});
test('seniority, function, industry and evidence all move the score', () => {
  const s = (o) => L.scoreContact(L.newContact(o)).score;
  const base = { company: 'Acme', industry: 'Fintech' };
  assert.ok(s({ ...base, title: 'VP Talent Acquisition' }) > s({ ...base, title: 'Director Talent Acquisition' }));
  assert.ok(s({ ...base, title: 'Director Talent Acquisition' }) > s({ ...base, title: 'Senior Manager Talent Acquisition' }));
  assert.ok(s({ ...base, title: 'Senior Manager Talent Acquisition' }) > s({ ...base, title: 'Manager Talent Acquisition' }));
  assert.ok(s({ ...base, title: 'Head of Talent Acquisition' }) > s({ ...base, title: 'Head of Engineering' }));
  assert.ok(s({ ...base, title: 'Head of Engineering' }) > s({ ...base, title: 'Head of Sales' }));
  assert.ok(s({ title: 'Head of HR', industry: 'Banking' }) > s({ title: 'Head of HR', industry: 'Software' }));
  assert.ok(s({ title: 'Head of HR', industry: 'Software' }) > s({ title: 'Head of HR', industry: 'Retail' }));
  assert.ok(s({ ...base, title: 'Head of HR', notes: 'Met at an event in Pune last month, friendly.' }) > s({ ...base, title: 'Head of HR' }));
  assert.ok(s({ ...base, title: 'Head of HR', notes: 'They are hiring 30 engineers after new funding.' }) > s({ ...base, title: 'Head of HR', notes: 'Met at an event in Pune last month, friendly.' }));
});
test('score stays within 0-100 and explains itself', () => {
  const top = L.scoreContact(L.newContact({ title: 'Chief Human Resources Officer', industry: 'Fintech', email: 'cfo@x.example.com', notes: 'Hiring 40 engineers this quarter after Series B funding.' }));
  assert.equal(top.score, 100);
  assert.equal(top.tier, 'hot');
  assert.ok(top.reasons.length >= 4);
  assert.equal(top.reasons.reduce((n, r) => n + r.points, 0), 100);
  const low = L.scoreContact(L.newContact({}));
  assert.ok(low.score >= 0 && low.score < 45);
  assert.equal(low.tier, 'cold');
});

section('Outlook link');
test('work Outlook deeplink carries to, cc, subject and body', () => {
  const link = L.outlookLink('outlook_work', { to: 'a@b.example.com', cc: 'boss@x.example.com', subject: 'Hi & hello', body: 'Line 1\nLine 2 100%' });
  const u = new URL(link);
  assert.equal(u.origin + u.pathname, 'https://outlook.office.com/mail/deeplink/compose');
  assert.equal(u.searchParams.get('to'), 'a@b.example.com');
  assert.equal(u.searchParams.get('cc'), 'boss@x.example.com');
  assert.equal(u.searchParams.get('subject'), 'Hi & hello');
  assert.equal(u.searchParams.get('body'), 'Line 1\nLine 2 100%');
  assert.ok(!link.includes('+'), 'spaces must be %20, not +');
});
test('no CC parameter when CC is empty; Outlook.com and mailto variants', () => {
  assert.ok(!L.outlookLink('outlook_work', { to: 'a@b.example.com', cc: '', subject: 's', body: 'b' }).includes('cc='));
  assert.ok(L.outlookLink('outlook_com', { to: 'a@b.example.com', subject: 's', body: 'b' }).startsWith('https://outlook.live.com/mail/0/deeplink/compose?'));
  const m = L.outlookLink('mailto', { to: 'a@b.example.com', cc: 'c@d.example.com', subject: 'Hi there', body: 'x\ny' });
  assert.ok(m.startsWith('mailto:a%40b.example.com?cc=c%40d.example.com&subject=Hi%20there&body=x%0D%0Ay'));
});

section('Dashboard stats');
test('stats are computed from activities, with angle attribution', () => {
  const c1 = { id: 1, ...L.newContact({ firstName: 'A', email: 'a@x.example.com', industry: 'Fintech', campaign: 'C1' }, THU) };
  const c2 = { id: 2, ...L.newContact({ firstName: 'B', email: 'b@x.example.com', industry: 'Fintech', campaign: 'C1' }, THU) };
  const c3 = { id: 3, ...L.newContact({ firstName: 'C', email: 'c@x.example.com', industry: 'Technology', campaign: 'C2' }, THU) };
  let contacts = [c1, c2, c3];
  const acts = [];
  const commit = (r) => { assert.equal(r.ok, true); contacts = contacts.map((c) => (c.id === r.contact.id ? r.contact : c)); acts.push(...r.activities); };
  const get = (id) => contacts.find((c) => c.id === id);
  for (const c of contacts) acts.push(...L.addedActivities(c, new Date(2026, 10, 2, 9)));

  const D = (d, h = 10) => new Date(2026, 10, d, h);
  commit(L.applySent(get(1), draft({ kind: 'first', angle: 'Angle A' }), settings, D(2), 0));
  commit(L.applySent(get(2), draft({ kind: 'first', angle: 'Angle A' }), settings, D(2), 1));
  commit(L.applySent(get(3), draft({ kind: 'first', angle: 'Angle B' }), settings, D(2), 2));
  commit(L.applySent(get(1), draft({ subject: '', angle: 'Cost of open roles' }), settings, D(5), 0)); // follow-up 1
  commit(L.applyReply(get(1), 'positive', D(6)));     // credited to the follow-up, not the first email
  commit(L.applyMeeting(get(1), D(9)));
  commit(L.applyReply(get(3), 'negative', D(4)));     // credited to Angle B
  commit(L.applyBounce(get(2), D(3)));
  commit(L.applyLinkedInRequest(get(2), 'hi', D(3)));

  const stats = L.computeStats(contacts, acts, { days: 0 }, THU);
  const t = stats.tiles;
  assert.equal(t.firstEmails, 3);
  assert.equal(t.followUps, 1);
  assert.equal(t.replies, 2);
  assert.equal(t.replyRate, 66.7);
  assert.equal(t.interested, 1);
  assert.equal(t.meetings, 1);
  assert.equal(t.meetingRate, 33.3);
  assert.equal(t.activeOpportunities, 1);
  assert.equal(t.bounces, 1);
  assert.equal(t.optouts, 0);
  assert.equal(t.linkedinRequests, 1);
  assert.equal(t.added, 3);
  assert.equal(t.researched, 0);
  assert.equal(t.followUpsDue, 0);
  assert.deepEqual(stats.funnel.map((f) => f.value), [3, 3, 2, 1, 1]);

  const angle = Object.fromEntries(stats.angles.map((a) => [a.angle, a]));
  assert.equal(angle['Cost of open roles'].replies, 1);
  assert.equal(angle['Cost of open roles'].sent, 1);
  assert.equal(angle['Cost of open roles'].interested, 1);
  assert.equal(angle['Angle A'].sent, 2);
  assert.equal(angle['Angle A'].replies, 0);
  assert.equal(angle['Angle B'].replies, 1);
  assert.equal(angle['Angle B'].replyRate, 100);

  const fin = stats.byIndustry.find((r) => r.industry === 'Fintech');
  assert.deepEqual([fin.emailed, fin.replies, fin.meetings, fin.replyRate], [2, 1, 1, 50]);

  // Emails per day: 3 on the 2nd, 1 on the 5th.
  const perDay = Object.fromEntries(stats.perDay.map((d) => [d.date, d.count]));
  assert.equal(perDay['2026-11-02'], 3);
  assert.equal(perDay['2026-11-05'], 1);
  assert.equal(stats.perDay.length, 30);

  // Filters: campaign and industry narrow everything; date range drops older activity.
  assert.equal(L.computeStats(contacts, acts, { campaign: 'C2' }, THU).tiles.firstEmails, 1);
  assert.equal(L.computeStats(contacts, acts, { industry: 'Fintech' }, THU).tiles.replies, 1);
  const week = L.computeStats(contacts, acts, { days: 7 }, THU); // 6-12 Nov
  assert.equal(week.tiles.firstEmails, 0);
  assert.equal(week.tiles.replies, 1);
  assert.equal(week.tiles.meetings, 1);
  assert.equal(week.perDay.length, 7);
  // The reply inside the range is still credited to the email sent before the range.
  assert.equal(week.angles.find((a) => a.angle === 'Cost of open roles').replies, 1);
});
test('follow-ups due today tile', () => {
  const due = mk({ _state: { status: 'in_sequence', step: 1, nextFollowUpAt: '2026-11-12' } });
  assert.equal(L.computeStats([due], [], {}, THU).tiles.followUpsDue, 1);
});

section('Export');
test('CSV export quotes commas, quotes and line breaks', () => {
  const csv = L.contactsToCsv([{ ...L.newContact({ firstName: 'A', company: 'Acme, Inc', notes: 'said "hi"\nthen left', email: 'a@x.example.com' }) }]);
  const lines = csv.split('\r\n');
  assert.ok(lines[0].startsWith('First Name,Last Name,Title,Company,Email,Person Linkedin Url'));
  assert.ok(csv.includes('"Acme, Inc"'));
  assert.ok(csv.includes('"said ""hi""\nthen left"'));
});

section('AI research');
test('source domain', () => {
  assert.equal(L.sourceDomain('https://www.Example.com/news/a?b=1'), 'example.com');
  assert.equal(L.sourceDomain('not a url'), '');
});
test('research is stored on the contact (not the notes) and logged', () => {
  const c = mk({ notes: 'mine' });
  const r = L.applyResearch(c, { mode: 'web', summary: 's', facts: [{ text: 'Hiring 20 engineers', kind: 'hiring' }] }, THU);
  assert.equal(r.contact.notes, 'mine');
  assert.equal(r.contact.research.at, THU.toISOString());
  assert.equal(r.activities[0].type, 'ai_research');
  assert.equal(r.activities[0].facts, 1);
});
test('fresh research is shared with colleagues at the same company, without personal facts', () => {
  const researched = L.applyResearch(mk({ firstName: 'Ravi', company: 'Acme Fintech Ltd' }), {
    mode: 'web', facts: [{ text: 'Raised Series B', kind: 'funding' }, { text: 'Ravi posted about burnout', kind: 'person' }],
  }, THU).contact;
  const colleague = mk({ firstName: 'Zoya', company: 'ACME Fintech Pvt. Ltd.' });
  const shared = L.companyResearchFor(colleague, [researched, colleague], THU);
  assert.equal(shared.sharedFrom, 'Ravi Rao');
  assert.deepEqual(shared.facts.map((f) => f.text), ['Raised Series B']);
  // Own research comes back whole.
  assert.equal(L.companyResearchFor(researched, [researched], THU).facts.length, 2);
  // Stale after 14 days.
  assert.equal(L.companyResearchFor(colleague, [researched, colleague], new Date(2026, 10, 27, 10)), null);
  // Pasted research is personal to that contact and never shared.
  const pasted = L.applyResearch(mk({ company: 'Beta Bank' }), { mode: 'paste', facts: [{ text: 'x', kind: 'hiring' }] }, THU).contact;
  assert.equal(L.companyResearchFor(mk({ company: 'Beta Bank' }), [pasted], THU), null);
});
test('chosen facts are appended to notes once, with date and source', () => {
  const facts = [
    { text: 'Hiring 20 backend engineers', date: 'Oct 2026', source: { url: 'https://www.acme.example.com/careers' } },
    { text: 'Opened a Pune office', date: '', source: null },
  ];
  const once = L.notesWithFacts('Met at a meetup.', facts);
  assert.equal(once, 'Met at a meetup.\n- Hiring 20 backend engineers (Oct 2026, acme.example.com)\n- Opened a Pune office');
  assert.equal(L.notesWithFacts(once, facts), once);
  assert.equal(L.notesWithFacts('', [facts[1]]), '- Opened a Pune office');
});
test('research prompts: facts only, no LinkedIn scraping, no private life', () => {
  const sys = AI.buildResearchSystemPrompt();
  assert.match(sys, /ONLY facts found/);
  assert.match(sys, /Never guess/);
  assert.match(sys, /private life/);
  const web = AI.buildResearchPrompt(mk(), 'web');
  assert.match(web, /Do not open LinkedIn pages/);
  assert.match(web, /Acme Fintech/);
  const paste = AI.buildResearchPrompt(mk(), 'paste', 'We are hiring 5 QA engineers in Pune');
  assert.match(paste, /hiring 5 QA engineers/);
});
test('research output is cleaned: kinds, URLs, limits', () => {
  const r = AI.normaliseResearch({
    summary: ' Growing fast. ',
    opportunity: 'They are hiring QA.',
    facts: [
      { text: 'Hiring QA', kind: 'HIRING', date: 'Oct 2026', source_url: 'https://a.example.com/jobs' },
      { text: 'Something', kind: 'weird', source_url: 'javascript:alert(1)' },
      { text: '' },
      ...Array.from({ length: 10 }, (_, i) => ({ text: `f${i}` })),
    ],
  }, { mode: 'web', sources: [{ url: 'https://a.example.com/jobs', title: 'Jobs' }, { url: 'https://a.example.com/jobs', title: 'dup' }] });
  assert.equal(r.summary, 'Growing fast.');
  assert.equal(r.facts.length, 8);
  assert.equal(r.facts[0].kind, 'hiring');
  assert.deepEqual(r.facts[0].source, { url: 'https://a.example.com/jobs', title: 'Jobs' });
  assert.equal(r.facts[1].kind, 'other');
  assert.equal(r.facts[1].source, null);
  assert.equal(r.sources.length, 1);
});
test('web research only on Gemini or Claude', () => {
  assert.equal(AI.canWebResearch({ aiProvider: 'gemini' }), true);
  assert.equal(AI.canWebResearch({ aiProvider: 'anthropic' }), true);
  assert.equal(AI.canWebResearch({ aiProvider: 'groq' }), false);
  assert.equal(AI.canWebResearch({ aiProvider: 'templates' }), false);
});

// Provider calls with a fake fetch (no network).
async function withFetch(fake, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return fake(calls.length); };
  try { return await fn(calls); } finally { globalThis.fetch = real; }
}
const json = (obj, status = 200) => ({ ok: status < 400, status, json: async () => obj });
const RESEARCH_TEXT = '```json\n{"summary":"Hiring.","facts":[{"text":"Hiring 12 engineers","kind":"hiring","date":"Oct 2026","source_url":"https://acme.example.com/careers"}],"opportunity":"Open engineering roles."}\n```';

test('Gemini web research sends the Google Search tool and reads grounding sources', () => withFetch(
  () => json({ candidates: [{ content: { parts: [{ text: RESEARCH_TEXT }] }, groundingMetadata: {
    groundingChunks: [{ web: { uri: 'https://acme.example.com/careers', title: 'acme.example.com' } }],
    searchEntryPoint: { renderedContent: '<div>chips</div>' } } }] }),
  async (calls) => {
    const r = await AI.researchCompany({ contact: mk(), settings: { aiProvider: 'gemini', aiKey: 'k' } });
    assert.deepEqual(calls[0].body.tools, [{ googleSearch: {} }]);
    assert.equal(calls[0].body.generationConfig.responseMimeType, undefined);
    assert.equal(r.facts[0].text, 'Hiring 12 engineers');
    assert.equal(r.sources[0].url, 'https://acme.example.com/careers');
    assert.equal(r.searchHtml, '<div>chips</div>');
    assert.equal(r.mode, 'web');
  }));
test('Claude web research uses the web search tool and continues after pause_turn', () => withFetch(
  (n) => n === 1
    ? json({ stop_reason: 'pause_turn', content: [{ type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://news.example.com/a', title: 'News' }] }] })
    : json({ stop_reason: 'end_turn', content: [{ type: 'text', text: RESEARCH_TEXT, citations: [{ type: 'web_search_result_location', url: 'https://acme.example.com/careers', title: 'Careers' }] }] }),
  async (calls) => {
    const r = await AI.researchCompany({ contact: mk(), settings: { aiProvider: 'anthropic', aiKey: 'k' } });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].body.tools, [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5 }]);
    assert.equal(calls[0].body.model, 'claude-opus-5-5');
    assert.equal(calls[0].init.headers['anthropic-dangerous-direct-browser-access'], 'true');
    assert.equal(calls[1].body.messages.at(-1).role, 'assistant');
    assert.deepEqual(r.sources.map((s) => s.url), ['https://news.example.com/a', 'https://acme.example.com/careers']);
    assert.equal(r.facts[0].source.title, 'Careers');
  }));
test('Claude refusal and rate limits give friendly errors', async () => {
  await withFetch(() => json({ stop_reason: 'refusal', content: [] }), () =>
    assert.rejects(AI.researchCompany({ contact: mk(), settings: { aiProvider: 'anthropic', aiKey: 'k' } }), /declined/));
  await withFetch(() => json({ error: { message: 'slow down' } }, 429), () =>
    assert.rejects(AI.researchCompany({ contact: mk(), settings: { aiProvider: 'gemini', aiKey: 'k' } }), /not included on a free Gemini key/));
});
test('pasted text works with any AI provider, is capped, and never sends a search tool', () => withFetch(
  () => json({ choices: [{ message: { content: RESEARCH_TEXT } }] }),
  async (calls) => {
    const r = await AI.researchFromText({ contact: mk(), text: 'x'.repeat(AI.PASTE_LIMIT + 50), settings: { aiProvider: 'groq', aiKey: 'k' } });
    assert.equal(r.mode, 'paste');
    assert.equal(r.truncated, true);
    assert.equal(calls[0].body.tools, undefined);
    assert.ok(!calls[0].body.messages[1].content.includes('x'.repeat(AI.PASTE_LIMIT + 1)));
  }));
test('research needs an AI provider and a company', async () => {
  await assert.rejects(AI.researchCompany({ contact: mk(), settings: { aiProvider: 'templates' } }), /Gemini/);
  await assert.rejects(AI.researchCompany({ contact: mk(), settings: { aiProvider: 'groq', aiKey: 'k' } }), /Gemini|paste/);
  await assert.rejects(AI.researchCompany({ contact: mk({ company: '' }), settings: { aiProvider: 'gemini', aiKey: 'k' } }), /company/);
  await assert.rejects(AI.researchFromText({ contact: mk(), text: 'short', settings: { aiProvider: 'gemini', aiKey: 'k' } }), /Paste/);
});

section('Company pause and accounts');
test('a reply pauses everyone else at the company who is still being emailed', () => {
  const replier = mk({ firstName: 'Ravi', company: 'Acme Fintech Ltd', _state: { status: 'replied', step: 1 } });
  const inSeq = mk({ firstName: 'Zoya', company: 'ACME Fintech Pvt. Ltd.', _state: { status: 'in_sequence', step: 2, nextFollowUpAt: '2026-11-13' } });
  const fresh = mk({ firstName: 'Kiran', company: 'Acme Fintech' });
  const done = mk({ firstName: 'Old', company: 'Acme Fintech', _state: { status: 'no_response', step: 4 } });
  const other = mk({ company: 'Beta Bank' });
  const ups = L.companyPause(replier, [replier, inSeq, fresh, done, other], THU);
  assert.deepEqual(ups.map((u) => u.contact.id).sort(), [inSeq.id, fresh.id].sort());
  for (const u of ups) {
    assert.equal(u.contact.status, 'paused');
    assert.equal(u.contact.nextFollowUpAt, null);
    assert.equal(u.activities[0].type, 'account_paused');
    assert.equal(L.nextEmailKind(u.contact), null);
  }
  const pausedAll = ups.map((u) => u.contact);
  const q = L.buildQueues(pausedAll, [], settings, THU);
  assert.equal(q.first.length + q.followups.length + q.linkedin.length, 0);
});
test('resuming a company restores each contact; overdue follow-ups become due today', () => {
  const replier = mk({ company: 'Acme', _state: { status: 'replied', step: 1 } });
  const a = mk({ company: 'Acme', _state: { status: 'in_sequence', step: 2, nextFollowUpAt: '2026-11-10' } });
  const b = mk({ company: 'Acme', _state: { status: 'in_sequence', step: 1, nextFollowUpAt: '2026-11-20' } });
  const c = mk({ company: 'Acme' });
  const paused = L.companyPause(replier, [replier, a, b, c], THU).map((u) => u.contact);
  const back = L.companyResume(replier, [replier, ...paused], THU);
  const byId = Object.fromEntries(back.map((u) => [u.contact.id, u.contact]));
  assert.deepEqual([byId[a.id].status, byId[a.id].nextFollowUpAt], ['in_sequence', '2026-11-12']);
  assert.deepEqual([byId[b.id].status, byId[b.id].nextFollowUpAt], ['in_sequence', '2026-11-20']);
  assert.deepEqual([byId[c.id].status, byId[c.id].nextFollowUpAt], ['new', null]);
  assert.equal(byId[a.id].pausedFrom, undefined);
  assert.equal(back[0].activities[0].type, 'account_resumed');
});
test('target industries are editable and drive industry fit', () => {
  const c = L.newContact({ title: 'Head of HR', industry: 'Healthcare', email: 'a@x.example.com' });
  const def = L.scoreContact(c);
  const custom = L.scoreContact(c, { ...settings, icpBest: 'Healthcare, Pharma', icpGood: '' });
  assert.equal(custom.score - def.score, 16);
  assert.ok(custom.reasons.some((r) => r.text === 'Best-fit industry'));
  assert.equal(L.icpRegex(''), null);
  assert.ok(L.icpRegex('C++, .NET').test('we use c++'));
});
test('buying signals come from notes or AI research facts', () => {
  const base = { title: 'Head of HR', industry: 'Fintech', email: 'a@x.example.com' };
  const none = L.scoreContact(L.newContact(base)).score;
  const growth = L.scoreContact({ ...L.newContact(base), research: { facts: [{ text: 'Raised Series B', kind: 'funding' }] } }).score;
  const hiring = L.scoreContact({ ...L.newContact(base), research: { facts: [{ text: 'Careers page lists 12 roles', kind: 'hiring' }] } }).score;
  assert.deepEqual([growth - none, hiring - none], [15, 25]);
  assert.ok(L.scoreContact(L.newContact({ ...base, email: '', linkedin: 'https://linkedin.com/in/x' })).score === none - 5);
});
test('accounts group contacts by company with progress, next follow-up and research', () => {
  const r1 = mk({ firstName: 'Ravi', company: 'Acme Fintech Ltd', _state: { status: 'replied', step: 1, replySentiment: 'positive' } });
  const z = mk({ firstName: 'Zoya', company: 'Acme Fintech', _state: { status: 'in_sequence', step: 2, nextFollowUpAt: '2026-11-12', research: { mode: 'web', at: '2026-11-10T00:00:00.000Z', summary: 'Hiring', facts: [] } } });
  const b = mk({ company: 'Beta Bank', _state: { status: 'paused', step: 1 } });
  const acts = [{ contactId: r1.id, type: 'reply', sentiment: 'positive', at: '2026-11-11T09:00:00.000Z' }, { contactId: z.id, type: 'email_sent', kind: 'followup', at: '2026-11-12T09:00:00.000Z' }];
  const accounts = L.buildAccounts([r1, z, b], acts, settings, THU);
  const acme = accounts.find((a) => a.key === 'acme fintech');
  assert.equal(acme.contacts.length, 2);
  assert.equal(acme.emailsSent, 3);
  assert.equal(acme.replies, 1);
  assert.equal(acme.nextFollowUpAt, '2026-11-12');
  assert.equal(acme.dueNow, true);
  assert.equal(acme.state, 'talking');
  assert.equal(acme.research.summary, 'Hiring');
  assert.equal(acme.lastActivityAt, '2026-11-12T09:00:00.000Z');
  assert.equal(accounts.find((a) => a.key === 'beta bank').state, 'paused');
});

section('Dashboard 2');
test('emails sent, reply breakdown and active accounts', () => {
  const a = { id: 1, ...L.newContact({ firstName: 'A', company: 'Acme', email: 'a@x.example.com', campaign: 'Nov' }, THU) };
  const b = { id: 2, ...L.newContact({ firstName: 'B', company: 'Acme Ltd', email: 'b@x.example.com', campaign: 'Nov' }, THU) };
  const c = { id: 3, ...L.newContact({ firstName: 'C', company: 'Beta', email: 'c@x.example.com', campaign: 'Dec' }, THU) };
  let contacts = [a, b, c];
  const acts = [];
  const commit = (r) => { contacts = contacts.map((x) => (x.id === r.contact.id ? r.contact : x)); acts.push(...r.activities); };
  const get = (id) => contacts.find((x) => x.id === id);
  const D = (d) => new Date(2026, 10, d, 10);
  commit(L.applySent(get(1), draft({ kind: 'first' }), settings, D(10), 0));
  commit(L.applySent(get(2), draft({ kind: 'first' }), settings, D(10), 1));
  commit(L.applySent(get(3), draft({ kind: 'first' }), settings, D(11), 0));
  commit(L.applySent(get(3), draft({ subject: '' }), settings, D(12), 0));
  commit(L.applyReply(get(1), 'neutral', D(11)));
  commit(L.applyReply(get(1), 'positive', D(12)));
  commit(L.applyReply(get(2), 'negative', D(12)));
  const st = L.computeStats(contacts, acts, {}, THU);
  assert.equal(st.tiles.emailsSent, 4);
  assert.deepEqual(st.replyBreakdown, { positive: 1, neutral: 0, negative: 1 });
  assert.equal(st.tiles.activeAccounts, 1);
  assert.equal(st.trend, null);

  const camps = L.campaignStats(contacts, acts);
  const nov = camps.find((r) => r.campaign === 'Nov');
  assert.deepEqual([nov.contacts, nov.emailed, nov.sent, nov.replies, nov.replyRate], [2, 2, 2, 2, 100]);
  const dec = camps.find((r) => r.campaign === 'Dec');
  assert.deepEqual([dec.sent, dec.replies, dec.replyRate], [2, 0, 0]);
});
test('trend compares with the period just before', () => {
  const c = { id: 9, ...L.newContact({ firstName: 'T', email: 't@x.example.com' }, THU) };
  const acts = [
    { contactId: 9, type: 'email_sent', kind: 'first', at: new Date(2026, 10, 3, 10).toISOString() },
    { contactId: 9, type: 'email_sent', kind: 'followup', at: new Date(2026, 10, 4, 10).toISOString() },
    { contactId: 9, type: 'email_sent', kind: 'followup', at: new Date(2026, 10, 10, 10).toISOString() },
    { contactId: 9, type: 'email_sent', kind: 'followup', at: new Date(2026, 10, 11, 10).toISOString() },
    { contactId: 9, type: 'email_sent', kind: 'followup', at: new Date(2026, 10, 12, 10).toISOString() },
  ];
  const st = L.computeStats([c], acts, { days: 7 }, THU); // 6-12 Nov vs 30 Oct-5 Nov
  assert.equal(st.tiles.emailsSent, 3);
  assert.equal(st.trend.emailsSent, 50);
  assert.equal(st.trend.replies, null);
});

section('Jay feedback: order, format, Outlook');
test('first emails finish one company before the next', () => {
  const a1 = mk({ firstName: 'A1', company: 'Alpha Bank', title: 'CHRO', notes: 'Hiring 20 engineers' });
  const b1 = mk({ firstName: 'B1', company: 'Beta Tech', title: 'VP Engineering', notes: 'Hiring 5 engineers' });
  const a2 = mk({ firstName: 'A2', company: 'Alpha Bank Ltd', title: 'Analyst' });
  const b2 = mk({ firstName: 'B2', company: 'Beta Tech', title: 'Manager' });
  const q = L.buildQueues([a2, b2, b1, a1], [], settings, THU);
  assert.deepEqual(q.first.map((c) => c.firstName), ['A1', 'A2', 'B1', 'B2']);
  const byScore = L.buildQueues([a2, b2, b1, a1], [], { ...settings, orderByAccount: false }, THU);
  assert.deepEqual(byScore.first.map((c) => c.firstName).slice(0, 2), ['A1', 'B1']);
});
test('emails are HTML in Aptos 11pt, escaped, with paragraphs', () => {
  const html = L.emailHtml('Hi <Asha>,\n\nLine one\nline two & more', settings);
  assert.match(html, /font-family: Aptos, Calibri, Arial, sans-serif; font-size: 11pt;/);
  assert.match(html, /Hi &lt;Asha&gt;,/);
  assert.match(html, /Line one<br>line two &amp; more/);
  assert.equal((html.match(/<p /g) || []).length, 2);
  assert.match(L.emailHtml('x', { emailFont: 'Calibri', emailFontSize: 12 }), /Calibri, Calibri, Arial, sans-serif; font-size: 12pt/);
});
test('CC lists are parsed and cleaned', () => {
  assert.deepEqual(L.parseAddressList('Boss@X.example.com; b@y.example.com, bad, boss@x.example.com'), ['boss@x.example.com', 'b@y.example.com']);
  assert.deepEqual(L.parseAddressList(''), []);
});
test('sends through Outlook keep the thread id and say how they were sent', () => {
  const r = L.applySent(mk(), draft({ kind: 'first', via: 'outlook', conversationId: 'CONV1', cc: 'boss@x.example.com' }), settings, THU, 0);
  assert.equal(r.contact.outlookConversationId, 'CONV1');
  assert.equal(r.activities[0].via, 'outlook');
  assert.equal(r.activities[0].cc, 'boss@x.example.com');
  const f = L.applySent(r.contact, draft({ via: 'outlook' }), settings, THU, 1);
  assert.equal(f.contact.outlookConversationId, 'CONV1');
  assert.equal(L.applySent(mk(), draft({ kind: 'first' }), settings, THU, 0).activities[0].via, 'manual');
});
test('incoming mail: replies, bounces and out-of-office are told apart', () => {
  const sent = { ...mk({ email: 'asha@acme.example.com' }), step: 1, status: 'in_sequence', outlookConversationId: 'C1', lastSentAt: '2026-11-10T09:00:00.000Z' };
  const other = { ...mk({ email: 'ravi@beta.example.com' }), step: 1, status: 'in_sequence', lastSentAt: '2026-11-10T09:00:00.000Z' };
  const list = [sent, other];
  const at = '2026-11-11T09:00:00.000Z';
  assert.equal(L.classifyInbound({ from: 'Asha@acme.example.com', subject: 'Re: hiring', conversationId: 'C1', receivedDateTime: at }, list).type, 'reply');
  assert.equal(L.classifyInbound({ from: 'ravi@beta.example.com', subject: 'Re: hello', conversationId: 'X', receivedDateTime: at }, list).contact.id, other.id);
  assert.equal(L.classifyInbound({ from: 'asha@acme.example.com', subject: 'Automatic reply: hiring', conversationId: 'C1', receivedDateTime: at }, list).type, 'auto');
  const b = L.classifyInbound({ from: 'postmaster@acme.example.com', subject: 'Undeliverable: hiring', bodyPreview: 'Delivery to ravi@beta.example.com failed', receivedDateTime: at }, list);
  assert.deepEqual([b.type, b.contact.id], ['bounce', other.id]);
  assert.equal(L.classifyInbound({ from: 'stranger@z.example.com', subject: 'Hi', receivedDateTime: at }, list), null);
  assert.equal(L.classifyInbound({ from: 'asha@acme.example.com', subject: 'Old', conversationId: 'C1', receivedDateTime: '2026-11-09T09:00:00.000Z' }, list), null);
  assert.equal(L.classifyInbound({ from: 'asha@acme.example.com', subject: 'Re', conversationId: 'C1', receivedDateTime: at }, [{ ...sent, status: 'replied' }]), null);
});
test('Gmail: compose link, raw message, threading headers and which mailbox sends', () => {
  const link = new URL(L.outlookLink('gmail', { to: 'a@b.example.com', cc: 'boss@x.example.com', subject: 'Hi & hello', body: 'Line 1\nLine 2' }));
  assert.equal(link.origin + link.pathname, 'https://mail.google.com/mail/');
  assert.deepEqual([link.searchParams.get('view'), link.searchParams.get('to'), link.searchParams.get('cc'), link.searchParams.get('su'), link.searchParams.get('body')],
    ['cm', 'a@b.example.com', 'boss@x.example.com', 'Hi & hello', 'Line 1\nLine 2']);
  assert.ok(L.MAIL_CLIENTS.gmail);

  assert.equal(L.sendVia({}), 'outlook');
  assert.equal(L.sendVia({ sendVia: 'gmail' }), 'gmail');
  assert.equal(L.base64Utf8('héllo ₹'), Buffer.from('héllo ₹', 'utf8').toString('base64'));
  assert.equal(L.base64Utf8('ab'), 'YWI=');

  const body = 'Hi Asha,\n\nRole is open – ₹ budget approved.';
  const mime = L.mimeMessage({ to: 'Asha@Acme.example.com', cc: ['boss@x.example.com', 'bad'], subject: 'Hiring at Acme', text: body, html: L.emailHtml(body) });
  const head = mime.split('\r\n\r\n')[0];
  assert.match(head, /^To: asha@acme\.example\.com\r\nCc: boss@x\.example\.com\r\nSubject: Hiring at Acme\r\n/);
  assert.match(head, /MIME-Version: 1\.0/);
  assert.ok(!/In-Reply-To|References/.test(head));
  const boundary = head.match(/boundary="([^"]+)"/)[1];
  const parts = mime.split('--' + boundary).slice(1, -1);
  assert.equal(parts.length, 2);
  const decode = (p) => Buffer.from(p.split('\r\n\r\n')[1].replace(/\s/g, ''), 'base64').toString('utf8');
  assert.match(parts[0], /text\/plain; charset="UTF-8"/);
  assert.equal(decode(parts[0]), body.replace(/\n/g, '\r\n'));
  assert.match(parts[1], /text\/html/);
  assert.match(decode(parts[1]), /font-family: Aptos.*11pt.*₹ budget approved/);
  assert.ok(mime.split('\r\n').every((line) => line.length <= 120));

  // Follow-ups carry the thread headers; a non-ASCII subject is encoded; header injection is not possible.
  const f = L.mimeMessage({ to: 'asha@acme.example.com', subject: 'Re: café\r\nBcc: evil@x.example.com', text: 'x', html: '<p>x</p>', inReplyTo: '<m1@mail.example.com>', references: '<m0@mail.example.com> <m1@mail.example.com>' });
  const fh = f.split('\r\n\r\n')[0];
  assert.match(fh, /In-Reply-To: <m1@mail\.example\.com>\r\nReferences: <m0@mail\.example\.com> <m1@mail\.example\.com>/);
  assert.match(fh, /Subject: =\?UTF-8\?B\?/);
  assert.ok(!/^Bcc:/m.test(fh));
  assert.throws(() => L.mimeMessage({ to: 'not-an-address', subject: 's', text: 'x', html: 'x' }), /recipient/);
  assert.ok(!/[+/=]/.test(L.base64Url('??>>~~ any text')));

  // Sent through Gmail: thread id kept, activity says gmail; a Gmail bounce is recognised.
  const r = L.applySent(mk(), draft({ kind: 'first', via: 'gmail', conversationId: 'T1' }), settings, THU, 0);
  assert.deepEqual([r.contact.outlookConversationId, r.activities[0].via], ['T1', 'gmail']);
  const sent = { ...mk({ email: 'ravi@beta.example.com' }), step: 1, status: 'in_sequence', outlookConversationId: 'T9', lastSentAt: '2026-11-10T09:00:00.000Z' };
  const b = L.classifyInbound({ from: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Failure)', bodyPreview: 'Address not found', conversationId: 'T9', receivedDateTime: '2026-11-11T09:00:00.000Z' }, [sent]);
  assert.equal(b.type, 'bounce');
  assert.equal(L.applyDetectedReply({ ...sent }, { bodyPreview: 'ok' }, THU, 'gmail').activities[0].via, 'gmail');
});
test('a detected reply stops follow-ups and waits for the user to classify it', () => {
  const sent = { ...mk(), step: 1, status: 'in_sequence', nextFollowUpAt: '2026-11-13' };
  const r = L.applyDetectedReply(sent, { bodyPreview: 'Sounds good, call me Tuesday' }, THU);
  assert.equal(r.contact.status, 'replied');
  assert.equal(r.contact.replyNeedsReview, true);
  assert.equal(r.contact.nextFollowUpAt, null);
  assert.equal(r.activities[0].via, 'outlook');
  assert.match(r.activities[0].preview, /Tuesday/);
  assert.equal(L.applyReply(r.contact, 'positive', THU).contact.replyNeedsReview, false);
});

test('first emails can carry a style hint so wording varies', () => {
  const p = AI.buildUserPrompt({ contact: mk(), kind: 'first', style: AI.STYLE_HINTS[1] });
  assert.match(p, /Style for this email: Open with a short, specific question/);
  assert.ok(!/Style for this email/.test(AI.buildUserPrompt({ contact: mk(), kind: 'first' })));
  assert.equal(new Set(AI.STYLE_HINTS).size, AI.STYLE_HINTS.length);
});

section('Clipped pages');
test('a clipped page is matched to the right contacts, strongest first', () => {
  const asha = { ...mk({ firstName: 'Asha', company: 'Acme Fintech Pvt Ltd', email: 'asha@acme.co.in', linkedin: 'https://www.linkedin.com/in/asha-rao-1' }) };
  const ravi = { ...mk({ firstName: 'Ravi', company: 'Acme Fintech', email: 'ravi@acme.co.in' }) };
  const gmail = { ...mk({ firstName: 'Gee', company: 'Gmail Person', email: 'someone@gmail.com' }) };
  const beta = { ...mk({ firstName: 'Bea', company: 'Beta Bank', email: 'bea@betabank.example.com' }) };
  const list = [asha, ravi, gmail, beta];
  const byProfile = L.matchClip({ url: 'https://in.linkedin.com/in/Asha-Rao-1/?trk=x', title: 'Asha Rao | LinkedIn' }, list);
  assert.equal(byProfile[0].contact.id, asha.id);
  assert.equal(byProfile[0].strength, 3);
  const bySite = L.matchClip({ url: 'https://careers.acme.co.in/jobs', title: 'Careers' }, list);
  assert.deepEqual(bySite.map((m) => m.contact.id).sort(), [asha.id, ravi.id].sort());
  assert.ok(bySite.every((m) => m.strength === 2));
  assert.equal(L.matchClip({ url: 'https://mail.google.com/x', title: 'Inbox' }, list).length, 0);
  const byName = L.matchClip({ url: 'https://news.example.org/a', title: 'Beta Bank opens a Pune tech centre' }, list);
  assert.deepEqual(byName.map((m) => [m.contact.id, m.strength]), [[beta.id, 1]]);
  const lumen = { ...mk({ firstName: 'Vik', company: 'Lumen Ridge Payments', email: 'v@lumenridge.example.net' }) };
  const short = { ...mk({ firstName: 'Sho', company: 'Beta Payments', email: 's@betapay.example.net' }) };
  const news = L.matchClip({ url: 'https://news.example.org/b', title: 'Lumen Ridge raises Series A; Beta wins award' }, [lumen, short]);
  assert.deepEqual(news.map((m) => m.contact.id), [lumen.id]);
});
test('a LinkedIn profile becomes a new contact with title and company', () => {
  const c = L.contactFromProfile({ url: 'https://www.linkedin.com/in/meera-k/?x=1', profile: { name: 'Meera Kulkarni', headline: 'Chief People Officer at Paylattice | Ex-HDFC' } });
  assert.deepEqual(c, { firstName: 'Meera', lastName: 'Kulkarni', title: 'Chief People Officer', company: 'Paylattice', linkedin: 'https://www.linkedin.com/in/meera-k/' });
  const d = L.contactFromProfile({ url: 'https://www.linkedin.com/in/x/', title: 'Arjun Sethi - VP Engineering - Northwind | LinkedIn', profile: { headline: 'VP Engineering' } });
  assert.equal(d.firstName, 'Arjun');
  assert.equal(d.title, 'VP Engineering');
});
test('clips are kept newest first, capped, de-duplicated by address, and logged', () => {
  let c = { ...mk(), id: 5 };
  for (let i = 0; i < 12; i++) c = L.applyClip(c, { url: `https://x.example.com/${i}`, title: `P${i}`, text: 'x'.repeat(20000) }, THU).contact;
  assert.equal(c.clips.length, L.CLIPS_PER_CONTACT);
  assert.equal(c.clips[0].title, 'P11');
  assert.equal(c.clips[0].text.length, L.CLIP_TEXT_LIMIT);
  const r = L.applyClip(c, { url: 'https://x.example.com/11', title: 'P11 again', kind: 'linkedin-post' }, THU);
  assert.equal(r.contact.clips.filter((x) => x.url === 'https://x.example.com/11').length, 1);
  assert.equal(r.contact.clips[0].kind, 'linkedin-post');
  assert.equal(r.activities[0].type, 'clipped');
  const id = r.contact.clips[0].id;
  assert.equal(L.applyClipDone(r.contact, id).contact.clips[0].used, true);
  assert.equal(L.applyClipDone(r.contact, id, true).contact.clips.length, L.CLIPS_PER_CONTACT - 1);
  assert.match(L.clipForResearch({ url: 'https://a.example.com', title: 'T', text: 'Hiring' }), /^Source URL: https:\/\/a.example.com\nPage title: T\n\nHiring$/);
});

for (const [name, fn] of queue) {
  if (name === null) { console.log(`\n${fn}`); continue; }
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failures.push(name); console.log(`  FAIL ${name}\n       ${e.message}`); }
}
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }
