// AI drafting. The only file that talks to an AI provider.
// Built-in templates work with no key; OpenAI / Gemini / Groq / Claude are optional.

import { fullName, followUpSubject, DEFAULT_PITCH, FACT_KINDS } from './logic.js';

export const PROVIDERS = {
  templates: { label: 'Built-in templates (free, no key)', defaultModel: '', needsKey: false, paceMs: 0 },
  gemini: { label: 'Google Gemini (free tier)', defaultModel: 'gemini-3.5-flash-lite', needsKey: true, paceMs: 6500, keyUrl: 'https://aistudio.google.com/apikey' },
  groq: { label: 'Groq (free tier)', defaultModel: 'openai/gpt-oss-120b', needsKey: true, paceMs: 2500, keyUrl: 'https://console.groq.com/keys' },
  openai: { label: 'OpenAI (paid)', defaultModel: 'gpt-6.2-sol', needsKey: true, paceMs: 1000, keyUrl: 'https://platform.openai.com/api-keys' },
  anthropic: { label: 'Anthropic Claude (paid)', defaultModel: 'claude-opus-5-5', needsKey: true, paceMs: 1200, keyUrl: 'https://console.anthropic.com/settings/keys' },
};

export const FOLLOW_UP_ANGLES = {
  1: 'Cost of open roles',
  2: 'Niche and leadership talent quality',
  3: 'Contract staffing / who owns hiring partners',
  4: 'Polite close-the-loop',
};

export function providerOf(settings) {
  return PROVIDERS[settings?.aiProvider] ? settings.aiProvider : 'templates';
}
export function modelOf(settings) {
  return (settings?.aiModel || '').trim() || PROVIDERS[providerOf(settings)].defaultModel;
}
/** Wait between calls in "Draft all" so free tiers don't rate-limit. */
export function paceMs(settings) {
  return PROVIDERS[providerOf(settings)].paceMs;
}

export function signatureOf(settings) {
  const sig = (settings?.signature || '').trim();
  if (sig) return sig;
  return [settings?.senderName, settings?.senderTitle, settings?.senderCompany].map((s) => (s || '').trim()).filter(Boolean).join('\n');
}

export function appendSignature(body, settings) {
  const text = String(body || '').trim();
  const sig = signatureOf(settings);
  if (!sig || text.endsWith(sig)) return text;
  return `${text}\n\n${sig}`;
}

/* ---------- prompts ---------- */

export function buildSystemPrompt(settings) {
  const sender = [settings?.senderName, settings?.senderTitle, settings?.senderCompany].filter(Boolean).join(', ');
  return [
    `You write outbound sales emails for ${sender || 'a business development manager at TalentiFi-X'}.`,
    `About the company (the only claims you may make about us): ${(settings?.pitch || '').trim() || DEFAULT_PITCH}`,
    'Rules:',
    'Goal: get a reply that books a quick 15-20 minute discovery call.',
    '- NEVER invent facts about the prospect\'s company, their hiring needs, their vendors or their problems.',
    '- Use ONLY the contact\'s research notes as evidence. Quote nothing that is not in the notes.',
    '- If the notes are empty or thin, write a role-based angle instead (what someone in that role typically cares about, phrased as a question, not a claim) and set "low_evidence": true.',
    '- Match the seniority of the reader: executives get brevity and business outcomes; managers get practical detail.',
    '- Anchor the email in the most relevant fact from the notes (a trend, open roles, growth, a change) and tailor it to this person\'s role and what they are measured on.',
    '- Lead with the business problem that fact implies for them, then position TalentiFi-X as the way to solve it, using only the claims above. Be specific about the value, not generic.',
    '- Sound confident and direct, never pushy. Do not exaggerate: no superlatives (best, leading, world-class, guaranteed), no promised results, no numbers that are not in the company claims or the notes.',
    '- No generic agency introduction ("We are a leading recruitment firm..."). No flattery. No buzzwords.',
    '- Concise, confident, plain text. No markdown, no bullet points, no emojis, no placeholders like [Name].',
    '- Exactly one call to action: a quick 15-20 minute discovery call.',
    '- Layout of every email body: first line is the greeting "Hi <first name>," on its own, then a blank line, then 2-4 short paragraphs of 1-3 sentences each, separated by blank lines (\\n\\n in the JSON string). Never one long block.',
    '- Do not add a signature; it is appended automatically.',
    '- Reply with a single JSON object and nothing else.',
  ].join('\n');
}

function contactBlock(contact) {
  return [
    `Name: ${fullName(contact)}`,
    `Title: ${contact.title || 'unknown'}`,
    `Company: ${contact.company || 'unknown'}`,
    `Industry: ${contact.industry || 'unknown'}`,
    `City: ${contact.city || 'unknown'}`,
    `Research notes: ${(contact.notes || '').trim() || '(none)'}`,
  ].join('\n');
}

function threadBlock(thread = []) {
  if (!thread.length) return '';
  return '\n\nEarlier emails in this thread (oldest first):\n' + thread
    .map((t, i) => `--- Email ${i + 1} (${t.kind === 'reply' ? 'our reply' : t.kind}, angle: ${t.angle || 'n/a'}) ---\nSubject: ${t.subject}\n${t.body}`)
    .join('\n\n');
}

export const STYLE_HINTS = [
  'Open with the single most relevant fact from the notes, stated plainly.',
  'Open with a short, specific question about their hiring situation.',
  'Open with what someone in their role is usually measured on, then connect it to the fact.',
  'Open with the business consequence of the fact (time, cost or risk), in one sentence.',
  'Open by naming the change at their company and why it makes hiring harder right now.',
];

export function buildUserPrompt({ contact, kind, step = 1, thread = [], style = '' }) {
  const who = contactBlock(contact);
  if (kind === 'first') {
    return `${who}\n\nWrite the FIRST email to this person.\n` +
      'Structure: Curiosity -> Problem -> Value -> Offer -> Reason to act -> CTA.\n' +
      'Length: 90-140 words in the body. Subject: specific, under 8 words.\n' +
      (style ? `Style for this email: ${style} Do not use stock openers such as "I hope this finds you well".\n` : '') +
      'Return JSON: {"subject": string, "body": string, "angle": string (3-6 words naming the angle), "evidence_used": string[] (phrases taken from the research notes, empty if none), "low_evidence": boolean}';
  }
  if (kind === 'followup') {
    const n = Math.min(Math.max(step, 1), 4);
    return `${who}${threadBlock(thread)}\n\nWrite follow-up number ${step} in the same thread. They have not replied.\n` +
      `Use a NEW angle, different from every earlier email. Angle for this step: ${FOLLOW_UP_ANGLES[n]}.\n` +
      'Length: 45-90 words. Do not repeat earlier sentences. Do not apologise for following up.\n' +
      'Return JSON: {"subject": string, "body": string, "angle": string, "evidence_used": string[], "low_evidence": boolean}';
  }
  if (kind === 'reply') {
    return `${who}${threadBlock(thread)}\n\nThey replied and are open to talking. Write a short answer (40-80 words) that thanks them and proposes a 15-20 minute call, asking for a time that suits them. Do not invent what they said.\n` +
      'Return JSON: {"subject": string, "body": string, "angle": "Reply", "evidence_used": string[], "low_evidence": boolean}';
  }
  return `${who}\n\nWrite a LinkedIn connection note. Maximum 280 characters. Friendly, specific to their role, no hard pitch, no meeting request, no signature.\n` +
    'Return JSON: {"note": string}';
}

/* ---------- parsing & errors ---------- */

/** Pull a JSON object out of whatever the model returned (fences, prose around it, etc.). */
export function parseAiJson(text) {
  let t = String(text ?? '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const attempts = [t];
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a !== -1 && b > a) {
    const slice = t.slice(a, b + 1);
    attempts.push(slice);
    // Raw line breaks inside strings are the most common model mistake.
    attempts.push(slice.replace(/"(?:[^"\\]|\\.)*"/gs, (s) => s.replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t')));
    attempts.push(attempts[2].replace(/,\s*([}\]])/g, '$1'));
  }
  for (const candidate of attempts) {
    try {
      const obj = JSON.parse(candidate);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
    } catch { /* try the next one */ }
  }
  throw new Error('The AI answer was not in the expected format. Please try again.');
}

export function normaliseDraft(obj) {
  const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v)).replace(/\\n/g, '\n').trim();
  const evidence = Array.isArray(obj.evidence_used) ? obj.evidence_used.map(str).filter(Boolean) : str(obj.evidence_used) ? [str(obj.evidence_used)] : [];
  return {
    subject: str(obj.subject).replace(/\s+/g, ' '),
    body: str(obj.body),
    angle: str(obj.angle),
    evidenceUsed: evidence,
    lowEvidence: obj.low_evidence === true || obj.low_evidence === 'true',
  };
}

/**
 * Safety net for the email layout, whatever the model returned:
 * a greeting line on its own, then short paragraphs separated by blank lines.
 */
export function formatEmailBody(body, contact = {}) {
  let text = String(body ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';
  const first = (contact.firstName || '').trim() || 'there';
  // "Hi Meera," (ends at punctuation or the line), or failing that "Hi Meera" followed by the sentence.
  const greet = text.match(/^(?:hi|hello|dear|hey)\b[^\n,.!?:]{0,40}?(?:[,:!]|(?=\n)|$)/i)
    || text.match(/^(?:hi|hello|dear|hey)[ \t]+[^\s,.!?:]+/i);
  let greeting = `Hi ${first},`;
  if (greet) {
    greeting = greet[0].trim().replace(/[:!]$/, ',');
    if (!greeting.endsWith(',')) greeting += ',';
    text = text.slice(greet[0].length).trim();
    if (!text) return greeting;
  }
  if (!/\n\s*\n/.test(text)) {
    // Single line breaks become paragraph breaks; one solid block is split every two sentences.
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length > 1) text = lines.join('\n\n');
    else {
      const sentences = text.match(/[^.!?]+[.!?]+(?:["')\]]+)?(?=\s|$)|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) || [text];
      if (sentences.length > 3) {
        const paras = [];
        for (let i = 0; i < sentences.length; i += 2) paras.push(sentences.slice(i, i + 2).join(' '));
        text = paras.join('\n\n');
      }
    }
  }
  return `${greeting}\n\n${text.replace(/\n{3,}/g, '\n\n')}`.trim();
}

export function friendlyError(status, provider, detail = '', opts = {}) {
  const name = PROVIDERS[provider]?.label?.split(' (')[0] || 'The AI provider';
  // Gemini's free key: web search is not included, and Google words that refusal as a quota or billing error.
  if (status === 429 && opts.webSearch && provider === 'gemini') {
    return 'Google Gemini refused the web search. Web search is not included on a free Gemini key, so on a free key waiting will not help: use "Paste from LinkedIn or a website" instead, turn on billing for the key in Google AI Studio, or switch to OpenAI or Claude in Settings. Writing emails still works on the free key. On a paid key this is a rate limit; try again in a minute.';
  }
  const outOfQuota = /no credits|credit balance|insufficient_quota|exceeded your current quota|billing/i.test(detail);
  // Gemini's free key has per-minute and per-day limits; running into one is not a money problem.
  if (status === 429 && provider === 'gemini' && outOfQuota) {
    return 'Google Gemini\'s free limit is used up for now. It resets every minute and every day: wait a minute and try again, and if it still refuses, today\'s free allowance is finished. Until then use the built-in templates in Settings, or turn on billing for the key in Google AI Studio.';
  }
  // No money on a paid account: waiting will not help, and it is not a wrong key.
  if (provider !== 'gemini' && (status === 429 || status === 402 || status === 403 || status === 400) && outOfQuota) {
    return `${name} accepted the key, but the account has no API credit. Add credit on the provider's billing page (a chat subscription such as ChatGPT Plus or Pro does not include API credit), or switch to Google Gemini (free) or the built-in templates in Settings.`;
  }
  if (status === 401 || status === 403) return `${name} rejected the API key. Check that the whole key was pasted in Settings, with nothing missing.`;
  if (status === 429) return `${name} rate limit reached. Wait a minute and try again, or switch to the built-in templates.`;
  if (status === 404) return `${name} does not know that model name. Check the model in Settings.`;
  if (status === 400 && /api.?key/i.test(detail)) return `${name} rejected the API key. Check the key in Settings.`;
  if (status >= 500) return `${name} is having trouble right now (error ${status}). Try again shortly.`;
  return `${name} returned an error (${status}). ${String(detail).slice(0, 160)}`.trim();
}

/* ---------- providers ---------- */

async function postJson(url, headers, body, provider, opts = {}) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch {
    throw new Error('Could not reach the AI provider. Check your internet connection.');
  }
  if (!res.ok) {
    let detail = '';
    try { const j = await res.json(); detail = j?.error?.message || JSON.stringify(j).slice(0, 200); } catch { /* ignore */ }
    const err = new Error(friendlyError(res.status, provider, detail, opts));
    err.status = res.status;
    throw err;
  }
  return res.json();
}

const ANTHROPIC_HEADERS = (key) => ({
  'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01',
  'anthropic-dangerous-direct-browser-access': 'true',
  // Server-side fallback: if a request is declined by a safety check, Anthropic retries on a suitable model.
  'anthropic-beta': 'server-side-fallback-2026-07-01',
});

/** Pull text and web sources out of an Anthropic response; stop on refusal or truncation. */
function readAnthropic(d) {
  if (d.stop_reason === 'refusal') throw new Error('Claude declined this request. Try rewording the notes or use another provider.');
  if (d.stop_reason === 'max_tokens') throw new Error('The AI answer was cut off. Please try again.');
  const text = (d.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const sources = [];
  for (const b of d.content || []) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content) if (r.url) sources.push({ url: r.url, title: r.title || r.url });
    }
    if (b.type === 'text' && Array.isArray(b.citations)) {
      for (const c of b.citations) if (c.url) sources.push({ url: c.url, title: c.title || c.url });
    }
  }
  return { text, sources };
}

/**
 * One call to the chosen provider.
 * opts.webSearch: let the model search the web (Gemini or Claude only).
 * Returns { text, sources: [{url,title}], searchHtml } (searchHtml = Google's search suggestions, Gemini only).
 */
async function callProviderRich(settings, system, user, opts = {}) {
  const provider = providerOf(settings);
  const model = modelOf(settings);
  const key = (settings.aiKey || '').trim();
  if (!key) throw new Error('Add an API key in Settings first, or switch to the built-in templates.');
  const web = !!opts.webSearch;

  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      // JSON mode is not used together with search, so the JSON is parsed from the text instead.
      generationConfig: web ? { temperature: 0.3 } : { responseMimeType: 'application/json', temperature: 0.7 },
    };
    if (web) body.tools = [{ googleSearch: {} }];
    const d = await postJson(url, { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body, provider, { webSearch: web });
    const cand = d.candidates?.[0] || {};
    const text = (cand.content?.parts || []).map((p) => p.text || '').join('');
    const gm = cand.groundingMetadata || {};
    const sources = (gm.groundingChunks || []).map((c) => c.web).filter((w) => w?.uri).map((w) => ({ url: w.uri, title: w.title || w.uri }));
    return { text, sources, searchHtml: gm.searchEntryPoint?.renderedContent || '' };
  }

  if (provider === 'openai') {
    // Responses API. JSON mode for drafts; plain text (parsed as JSON) when searching the web.
    const body = { model, instructions: system, input: user };
    if (web) body.tools = [{ type: 'web_search' }];
    else body.text = { format: { type: 'json_object' } };
    const d = await postJson('https://api.openai.com/v1/responses',
      { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body, provider);
    if (d.status === 'incomplete') throw new Error('The AI answer was cut off. Please try again.');
    const parts = (d.output || []).filter((o) => o.type === 'message').flatMap((o) => o.content || []);
    if (parts.some((c) => c.type === 'refusal')) throw new Error('OpenAI declined this request. Try rewording the notes or use another provider.');
    const texts = parts.filter((c) => c.type === 'output_text');
    const sources = texts.flatMap((c) => c.annotations || []).filter((a) => a.type === 'url_citation' && a.url).map((a) => ({ url: a.url, title: a.title || a.url }));
    return { text: texts.map((c) => c.text).join(''), sources, searchHtml: '' };
  }

  if (provider === 'groq') {
    if (web) throw new Error('Web research needs OpenAI, Google Gemini (free) or Anthropic Claude. Switch provider in Settings, or paste text instead.');
    const d = await postJson('https://api.groq.com/openai/v1/chat/completions',
      { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      { model, temperature: 0.7, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] },
      provider);
    return { text: d.choices?.[0]?.message?.content || '', sources: [], searchHtml: '' };
  }

  // Anthropic Claude
  const messages = [{ role: 'user', content: user }];
  const body = {
    model, max_tokens: 16000, system, messages,
    fallbacks: 'default',
    output_config: { effort: web ? 'medium' : 'low' },
  };
  if (web) body.tools = [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5 }];
  let text = '';
  const sources = [];
  // A long search can pause mid-turn; send the partial answer back so Claude continues.
  for (let round = 0; round < 3; round++) {
    const d = await postJson('https://api.anthropic.com/v1/messages', ANTHROPIC_HEADERS(key), body, provider);
    const part = readAnthropic(d);
    text += part.text;
    sources.push(...part.sources);
    if (d.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: d.content });
  }
  return { text, sources, searchHtml: '' };
}

async function callProvider(settings, system, user) {
  const { text } = await callProviderRich(settings, system, user);
  if (!text) throw new Error('The AI returned an empty answer. Please try again.');
  return text;
}

/* ---------- built-in templates (role-based, no key) ---------- */

export function roleBucket(contact) {
  const t = (contact.title || '').toLowerCase();
  if (/\b(talent|recruit\w*|hr|human resources?|people|chro|staffing|vendor\w*|procurement|hiring)\b/.test(t)) return 'hiring';
  if (/\b(engineering|technology|technical|cto|cio|ciso|data|product|qa|quality|cloud|security|cybersecurity|it|devops|ai|ml|software|platform|analytics)\b/.test(t)) return 'tech';
  return 'business';
}

function industryPhrase(contact) {
  const i = `${contact.industry || ''}`.toLowerCase();
  if (/fintech|bfsi|bank|financ|insur|nbfc|lending|payment/.test(i)) return 'fintech and BFSI';
  if (/tech|software|saas|internet|computer|cloud/.test(i)) return 'technology';
  return 'growing';
}

const hi = (c) => `Hi ${(c.firstName || '').trim() || 'there'},`;
/** "Acme Fintech Pvt. Ltd." -> "Acme Fintech": how you would say the name in an email. */
export function spokenCompany(name) {
  let s = (name || '').trim();
  const suffix = /[\s,]+(pvt\.?|private|ltd\.?|limited|inc\.?|incorporated|llc|llp|plc|corp\.?|corporation)$/i;
  while (suffix.test(s)) s = s.replace(suffix, '').trim();
  return s;
}
const at = (c) => (spokenCompany(c.company) ? ` at ${spokenCompany(c.company)}` : '');

const FIRST_TEMPLATES = {
  hiring: (c) => ({
    subject: `${c.firstName ? c.firstName + ', a' : 'A'} question on niche hiring`,
    angle: 'Hard-to-fill roles (hiring owner)',
    body: `${hi(c)}

Quick question: which roles${at(c)} have stayed open the longest this quarter?

For many ${industryPhrase(c)} teams it is not the volume hiring that hurts. It is the niche and leadership roles, where the right people are not applying and every extra week adds pressure on the business.

TalentiFi-X is a human-led, AI-assisted recruitment firm. Our recruiters use AI to map and screen the market quickly, then personally vet every profile, so you see a short list worth interviewing, not a pile of CVs.

I would like to take one hard-to-fill role and work it alongside your current partners, so you can compare results directly.

Would a 15-20 minute call next week be worth it, before this quarter's hiring plan gets locked?`,
  }),
  tech: (c) => ({
    subject: `${c.firstName ? c.firstName + ', a' : 'A'} question on your open roles`,
    angle: 'Team capacity (tech leader)',
    body: `${hi(c)}

Quick question: how much of your own week goes into interviewing people who turn out not to be the right fit?

For many ${industryPhrase(c)} leaders, open seats in engineering, QA, data, cloud or security quietly slow the roadmap, and screening weak profiles takes time away from the team.

TalentiFi-X is a human-led, AI-assisted recruitment firm. Our recruiters use AI to search and screen widely, then personally vet each candidate, so you only meet people who match the role.

I would like to take your single hardest open role and send a short, vetted list you can judge for yourself.

Would a 15-20 minute call next week be worth it, before the next sprint of interviews fills your calendar?`,
  }),
  business: (c) => ({
    subject: `${c.firstName ? c.firstName + ', a' : 'A'} question on key hires`,
    angle: 'Cost of unfilled key roles (business leader)',
    body: `${hi(c)}

Quick question: is there a role${at(c)} that, if it were filled tomorrow, would noticeably move your numbers?

For many ${industryPhrase(c)} businesses, the cost of a key seat staying empty rarely shows up in a budget, yet the team feels it every week in slower delivery and stretched managers.

TalentiFi-X is a human-led, AI-assisted recruitment firm. We cover permanent, leadership and contract hiring across tech, sales, operations and collections, and our recruiters personally vet every profile before you see it.

I would like to take one priority role and show you a short, vetted list you can judge for yourself.

Would a 15-20 minute call next week be worth it, while plans for the coming quarter are still open?`,
  }),
};

const FOLLOW_UP_TEMPLATES = {
  1: (c) => `${hi(c)}

Adding one thought to my earlier note. Every week a key role stays open, the work lands on the rest of the team and deadlines start to slip. That cost rarely appears in a hiring budget, but it is real.

Our recruiters focus on getting a short, vetted list in front of you quickly. Would a 15-20 minute call this week help you judge whether we can close one role faster?`,
  2: (c) => `${hi(c)}

A different angle, in case it is more relevant. For niche and leadership roles, the strongest people are usually not applying anywhere. Our recruiters approach them directly, and use AI only to widen the search, so each profile you see has been spoken to and vetted by a person.

If one such role is on your list, could we spend 15-20 minutes on it next week?`,
  3: (c) => `${hi(c)}

One more option that may fit better. If permanent headcount is hard to approve right now, we also provide contract staff across tech, sales, operations and collections, so work keeps moving while approvals catch up.

And if hiring partners are looked after by someone else${at(c)}, could you point me to the right person? Otherwise, happy to cover this in a 15-20 minute call.`,
  4: (c) => `${hi(c)}

I do not want to crowd your inbox, so this is my last note for now. If improving how niche, leadership or contract roles get filled becomes a priority, I would be glad to help.

If it is worth a conversation, a 15-20 minute call is all I need. If not, no reply needed, and thank you for your time.`,
};

export function templateDraft({ contact, kind, step = 1 }) {
  if (kind === 'first') {
    const t = FIRST_TEMPLATES[roleBucket(contact)](contact);
    return { subject: t.subject, body: t.body, angle: t.angle, evidenceUsed: [], lowEvidence: true };
  }
  if (kind === 'followup') {
    const n = Math.min(Math.max(step, 1), 4);
    return { subject: followUpSubject(contact.firstSubject), body: FOLLOW_UP_TEMPLATES[n](contact), angle: FOLLOW_UP_ANGLES[n], evidenceUsed: [], lowEvidence: true };
  }
  if (kind === 'reply') {
    return {
      subject: followUpSubject(contact.firstSubject), angle: 'Reply', evidenceUsed: [], lowEvidence: false,
      body: `${hi(c0(contact))}

Thank you for getting back to me. I will keep it short: a 15-20 minute call is enough for me to understand what you are hiring for and to share how we would approach it.

Please suggest a time that suits you this week or next, and I will send an invite.`,
    };
  }
  return { note: templateLinkedInNote(contact) };
}
const c0 = (c) => c;

export function templateLinkedInNote(contact) {
  const first = (contact.firstName || '').trim() || 'there';
  const co = spokenCompany(contact.company);
  const where = co && co.length <= 40 ? ` at ${co}` : '';
  const note = `Hi ${first}, I work with ${industryPhrase(contact)} teams on niche and leadership hiring at TalentiFi-X. Not pitching here. I would simply like to connect and follow what you are building${where}.`;
  return note.slice(0, 280);
}

/* ---------- public API ---------- */

/**
 * Draft an email. kind: 'first' | 'followup' | 'reply'.
 * Returns { subject, body, angle, evidenceUsed, lowEvidence }. Signature is appended.
 */
export async function generateDraft({ contact, kind, step = 1, thread = [], settings }) {
  const provider = providerOf(settings);
  let draft;
  if (provider === 'templates') {
    draft = templateDraft({ contact, kind, step });
  } else {
    const style = STYLE_HINTS[Math.floor(Math.random() * STYLE_HINTS.length)];
    const text = await callProvider(settings, buildSystemPrompt(settings), buildUserPrompt({ contact, kind, step, thread, style }));
    draft = normaliseDraft(parseAiJson(text));
    if (!draft.body) throw new Error('The AI answer had no email body. Please try again.');
    draft.body = formatEmailBody(draft.body, contact);
    if (!(contact.notes || '').trim()) draft.lowEvidence = true;
  }
  // Follow-ups and replies always stay in the original thread.
  if (kind !== 'first') draft.subject = followUpSubject(contact.firstSubject);
  if (kind === 'followup' && !draft.angle) draft.angle = FOLLOW_UP_ANGLES[Math.min(Math.max(step, 1), 4)];
  draft.body = appendSignature(draft.body, settings);
  return draft;
}

/** LinkedIn connection note, at most 280 characters. */
export async function generateLinkedInNote({ contact, settings }) {
  if (providerOf(settings) === 'templates') return templateLinkedInNote(contact);
  const text = await callProvider(settings, buildSystemPrompt(settings), buildUserPrompt({ contact, kind: 'linkedin' }));
  const note = String(parseAiJson(text).note || '').replace(/\s+/g, ' ').trim();
  if (!note) throw new Error('The AI answer had no note. Please try again.');
  return note.length <= 280 ? note : note.slice(0, 277).replace(/\s+\S*$/, '') + '...';
}

/** Settings "Test" button. */
export async function testProvider(settings) {
  const provider = providerOf(settings);
  if (provider === 'templates') return 'Built-in templates need no key. You are ready to go.';
  const text = await callProvider(settings, 'Reply with a single JSON object and nothing else.', 'Return JSON: {"ok": true}');
  parseAiJson(text);
  return `Connected to ${PROVIDERS[provider].label.split(' (')[0]} using ${modelOf(settings)}.`;
}

/* ---------- research (company web search, or text the user pasted) ---------- */

export const PASTE_LIMIT = 12000;

/** Which providers can search the web themselves. */
export function canWebResearch(settings) {
  return ['openai', 'gemini', 'anthropic'].includes(providerOf(settings));
}

export function buildResearchSystemPrompt() {
  return [
    'You are a research assistant for a business development manager at a recruitment firm (permanent, niche and leadership hiring, and contract staffing).',
    'Find facts that show whether a company may need hiring help soon: open roles, hiring announcements, funding, expansion, new offices or products, leadership changes, layoffs or restructuring.',
    'Rules:',
    '- State ONLY facts found in the sources or the text provided. Never guess, estimate or fill gaps.',
    '- Each fact: one short sentence, with a date when the source gives one, and the URL of the page it came from.',
    '- Check the company website, careers page and recent news. Prefer the last 12 months. Leave out anything older than 24 months.',
    '- About the person: only their professional role and what they have posted publicly about work. Nothing about private life, family, health, religion, politics or location beyond city.',
    '- If nothing useful is found, return an empty facts list and say so in the summary. That is a good answer.',
    '- Reply with a single JSON object and nothing else.',
  ].join('\n');
}

const RESEARCH_JSON = 'Return JSON: {"summary": string (2 sentences max), "facts": [{"text": string, "kind": "hiring"|"funding"|"expansion"|"leadership"|"news"|"person"|"other", "date": string (e.g. "Mar 2026", or ""), "source_url": string (or "")}] (at most 8, most useful first), "opportunity": string (one sentence: the best reason to contact them now, or "" if none)}';

export function buildResearchPrompt(contact, mode, pasted = '') {
  const who = `Company: ${contact.company || 'unknown'}\nIndustry: ${contact.industry || 'unknown'}\nCity: ${contact.city || 'unknown'}\nContact: ${fullName(contact)}, ${contact.title || 'unknown title'}`;
  if (mode === 'web') {
    return `${who}\n\nSearch the public web for recent news and hiring signals about this company. Use company websites, careers pages, news sites and press releases. Do not open LinkedIn pages.\n\n${RESEARCH_JSON}`;
  }
  return `${who}\n\nThe user copied the text below from LinkedIn or a website (a post, a profile, a job ad or a careers page). Pull out the useful facts. The source_url is "" unless a URL appears in the text.\n\n--- PASTED TEXT ---\n${pasted}\n--- END ---\n\n${RESEARCH_JSON}`;
}

/** Clean what the model returned. Sources found by the search are kept separately. */
export function normaliseResearch(obj, { mode, sources = [], searchHtml = '', provider = '' } = {}) {
  const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();
  const uniq = new Map();
  for (const s of sources) if (s?.url && !uniq.has(s.url)) uniq.set(s.url, { url: s.url, title: str(s.title) || s.url });
  const facts = (Array.isArray(obj?.facts) ? obj.facts : [])
    .map((f) => {
      const url = str(f?.source_url || f?.url);
      return {
        text: str(f?.text).slice(0, 240),
        kind: FACT_KINDS[str(f?.kind).toLowerCase()] ? str(f.kind).toLowerCase() : 'other',
        date: str(f?.date).slice(0, 20),
        source: /^https?:\/\//i.test(url) ? { url, title: uniq.get(url)?.title || '' } : null,
      };
    })
    .filter((f) => f.text)
    .slice(0, 8);
  return {
    mode,
    provider,
    summary: str(obj?.summary).slice(0, 400),
    opportunity: str(obj?.opportunity).slice(0, 300),
    facts,
    sources: [...uniq.values()].slice(0, 12),
    searchHtml: String(searchHtml || ''),
  };
}

/** Search the public web for the contact's company. Gemini or Claude only. */
export async function researchCompany({ contact, settings }) {
  if (providerOf(settings) === 'templates') throw new Error('Web research needs an AI provider. In Settings, choose Google Gemini (free) and add a key.');
  if (!canWebResearch(settings)) throw new Error('Web research needs OpenAI, Google Gemini (free) or Anthropic Claude. Switch provider in Settings, or paste text instead.');
  if (!(contact.company || '').trim()) throw new Error('Add the company name first.');
  const r = await callProviderRich(settings, buildResearchSystemPrompt(), buildResearchPrompt(contact, 'web'), { webSearch: true });
  return normaliseResearch(parseAiJson(r.text), { mode: 'web', sources: r.sources, searchHtml: r.searchHtml, provider: providerOf(settings) });
}

/** Pull facts out of text the user copied from LinkedIn or a website. Any AI provider. */
export async function researchFromText({ contact, text, settings }) {
  if (providerOf(settings) === 'templates') throw new Error('Pulling facts out of text needs an AI provider. In Settings, choose Google Gemini (free) and add a key.');
  const pasted = String(text || '').trim();
  if (pasted.length < 20) throw new Error('Paste a bit more text first: a post, a profile or a job ad.');
  const r = await callProviderRich(settings, buildResearchSystemPrompt(), buildResearchPrompt(contact, 'paste', pasted.slice(0, PASTE_LIMIT)));
  return { ...normaliseResearch(parseAiJson(r.text), { mode: 'paste', provider: providerOf(settings) }), truncated: pasted.length > PASTE_LIMIT };
}
