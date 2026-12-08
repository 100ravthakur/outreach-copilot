# Outreach Copilot

Personal outbound-sales tool for a business development manager at TalentiFi-X (human-led, AI-assisted recruitment: permanent, niche/leadership, contract staffing; targets tech, fintech, BFSI). Goal: less manual prospecting, more qualified meetings. It is NOT a bulk mailer: nothing is ever sent by the app.

## Stack

- Vite + React 18 (JavaScript/JSX), plain CSS with design tokens (light + dark via `prefers-color-scheme`).
- Dexie (IndexedDB) for storage. PapaParse (CSV) and SheetJS `xlsx` (Excel, loaded on demand) for import.
- Hash routing: `#today`, `#contacts`, `#import`, `#dashboard`, `#settings`.
- Static site, free to run, works with zero API keys. `netlify.toml` included.

## Commands

- `npm run dev` : dev server on http://localhost:5183
- `npm run test:server` : server tests on PGlite, run twice (direct, and through `pg` over a socket) (`tests/server.test.mjs`, `tests/server-pool.test.mjs`).
- `npm run dev:server` : the real server on :8080 with a throwaway database; `npm run dev -- --mode api` proxies /api to it.
- `npm start` : production server (needs DATABASE_URL and JWT_SECRET).
- `npm test` : `node tests/logic.test.mjs` (Node assert, no framework) then `tests/mailbox.test.mjs` (Gmail against a fake Google). Run after every change to `logic.js` or `ai.js`.
- `npm run build` : production build into `dist/`

## Code map

- `src/lib/logic.js` : ALL business rules as pure functions (no React, no storage, no network). Scoring, dedupe, import, send rules, schedules, Today queues, Outlook link, dashboard stats, CSV export, example contacts.
- `src/lib/db.js` : the ONLY storage entry point. `initStorage()` picks `remotedb.js` (the server, when `/api/health` answers) or `localdb.js` (IndexedDB via Dexie). Both expose the same functions. The AI key always stays in the browser (`oc-ai-key` in localStorage on the server path).
- `server/` : Express 5 + PostgreSQL. `app.js` = API (JWT sign-in: `/api/auth/enter` signs in or, on an invited email's first visit, creates the account with the typed password; Sign in with Google; invite list via ALLOWED_EMAILS) and serves `dist/`; `store.js` = the ONLY SQL (tables: users, settings, contacts, activities, drafts, counters; records are JSONB keyed by owner + the app's numeric id; `fromPool` for node-postgres, `fromPGlite` for tests/dev); `index.js` = production start (DATABASE_URL, JWT_SECRET, GOOGLE_CLIENT_ID); `dev.js` = local run on in-process PGlite. The server imports `src/lib/logic.js` for shared rules.
- `extension/` : Chrome MV3 clipper (activeTab, scripting, storage). `popup.js` captures the current tab (`capturePage`) and calls `/api/clips/match|attach|new-contact` with an extension key from `/api/auth/extension-key` (180-day JWT). The server allows CORS only for `chrome-extension://` origins. Rules: `matchClip`, `contactFromProfile`, `applyClip`, `clipForResearch` in logic.js; AI extraction stays in the web app (`researchClip`). Local preview: `/extension-preview/popup.html` on `npm run dev:server`.
- `src/lib/outlook.js` : the ONLY file that talks to Microsoft Graph (MSAL pop-up sign-in, send as the user, reply in thread via createReply, read inbox). `public/redirect.html` is the pop-up return page.
- `src/lib/gmail.js` : the ONLY file that talks to Gmail (Google Identity Services token pop-up, scopes `gmail.send` + `gmail.readonly`, raw MIME send built by `mimeMessage` in logic.js, thread headers for follow-ups, inbox read). Same functions as `outlook.js`; `actions.mailboxFor(settings)` picks one from `settings.sendVia` (`outlook` | `gmail`). The thread id is stored in `contact.outlookConversationId` for both. Tokens last one hour, so `actions.prepareMailbox()` must run inside the button click before sending or checking. Tests: `tests/mailbox.test.mjs`.
- `src/lib/ai.js` : the ONLY file that calls an AI provider. Providers (templates, Gemini, Groq, Anthropic), prompts, JSON parsing, friendly errors, templates.
- `src/actions.js` : glue. Re-reads the contact from storage, runs a `logic.js` rule, commits contact + activities.
- `src/App.jsx` : shell, nav, hash routing, loads all data and passes `store` down.
- `src/screens/` : `Today`, `Contacts`, `Accounts`, `Import`, `Dashboard`, `Settings`.
- `src/components/` : `EmailCard`, `LinkedInCard`, `ContactDrawer`, `ResearchPanel` (AI research review), `ui` (pills, in-page confirm, fields).
- `tests/logic.test.mjs` : one test per rule below, plus import/dedupe, column mapping, Outlook link, stats and angle attribution.

## Data model

- contact: name, title, company, email, linkedin, industry, city, notes, campaign, `status`, `step` (emails sent), `nextFollowUpAt` (YYYY-MM-DD), `firstSubject`, `replySentiment`, `linkedinStatus`, `skipUntil`.
- status: `new`, `in_sequence`, `replied`, `meeting`, `no_response`, `bounced`, `optout`, `suppressed`.
- activity: `{ contactId, type, at, ... }` with types `added`, `researched`, `email_sent` (kind `first` | `followup` | `reply`, step, subject, body, angle, cc), `reply` (sentiment), `meeting`, `bounce`, `optout`, `suppressed`, `linkedin_request`, `linkedin_connected`, `reopened`.

## Rules that must never break (each has a test)

1. Manager auto-CC on FIRST-TOUCH emails only. Follow-ups and replies: no CC by default. CC is always editable.
2. A contact can never get a second first-touch email.
3. `replied` / `meeting` / `bounced` / `optout` / `suppressed` never get follow-ups.
4. Marking sent: `step += 1`; next follow-up scheduled from the gaps (weekend dates move to Monday); after the last gap, status becomes `no_response`.
5. Follow-ups keep the thread: subject `Re: <original subject>`, a NEW angle each step, generated for review, never auto-sent.
6. Daily cap enforced (first emails + follow-ups per local day).
7. Every send / reply / meeting / bounce / opt-out / LinkedIn action is stored as an activity; the dashboard is computed from activities.

Research rules (tests in "AI research"): research is stored on `contact.research`, never written into notes until the user ticks facts and adds them; web research only via Gemini (`googleSearch` tool) or Claude (`web_search_20260209`); never fetch or scrape LinkedIn (the user pastes text instead); facts only from sources, each with its URL; nothing about private life; web research is shared with same-company contacts for 14 days, minus `kind: person` facts; pasted research is never shared.

Company pause: a reply or meeting pauses colleagues at the same normalised company who are `new` or `in_sequence` (status `paused`, which gets no emails); `companyResume` restores them, overdue follow-ups due today. Providers: templates, OpenAI (Responses API, `gpt-6.2-sol`), Gemini, Groq, Claude; web research on OpenAI, Gemini, Claude.

Sending rules: nothing is sent unless its draft is approved; `sendViaOutlook` re-checks every rule (first-touch guard, stop statuses, daily cap) before calling Outlook, then records it like "I sent it" (activity `via: outlook`, contact `outlookConversationId`). Inbound mail is matched by thread id or sender (`classifyInbound`): replies stop the sequence and pause the company (`replyNeedsReview` until the user classifies), bounces mark bounced, out-of-office is ignored.

AI rules: never invent facts about the prospect; use only the contact's research notes; thin notes mean a role-based angle and `low_evidence: true`; one 15-20 minute meeting CTA.

## Conventions

- New business rule: add a pure function to `logic.js` and a test first. UI calls it through `actions.js`.
- No `window.alert` / `confirm` / `prompt`. Use `ConfirmButton` or an in-page notice.
- Plain wording in the UI ("I sent it", not "Submit"). Must work at 400px wide with visible focus states.
- Colours only through the CSS tokens at the top of `src/styles.css`.
- Look: purple brand (`--accent`, `--hero` gradient), floating sidebar and top bar, 20px card radius. Dashboard (`#dashboard`) is the landing page. Motion lives at the end of `styles.css` inside `prefers-reduced-motion: no-preference`; numbers count up via `useCountUp` in Dashboard. Chart series colours `--series-1..3` are validated for colour-blind separation; keep them.
- Section colours via `data-kind`: `first` purple, `followup` blue, `linkedin` green, `reply` amber (cards, Today tabs). Dashboard tiles use `tone-*` classes.
- Example data must stay fictional (`example.com` addresses, invented companies).

## Roadmap

1. Done: Express + PostgreSQL accounts (`server/`). Next: scheduled jobs on the server (overnight research, sending and reply checks while the app is closed) and AI keys held server-side.
2. Microsoft Graph (`Mail.Send`, `Mail.ReadWrite`; needs IT admin consent): real Outlook drafts, automatic reply and bounce detection.
3. Claude API through a small server, so no key sits in the browser.
4. Research automation: done in the browser (web search + paste). Next: a server for scheduled research and higher limits.
5. Smaller items: per-campaign follow-up gaps, undo for the last action, reminder for meetings booked.
