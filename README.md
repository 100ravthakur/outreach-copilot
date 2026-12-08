# Outreach Copilot

A personal outbound-sales tool for a business development manager at TalentiFi-X. It cuts the manual work of prospecting (sorting a list, deciding who to write to, drafting, remembering follow-ups, logging replies) so more time goes into conversations that lead to meetings.

It is **not** a bulk mailer. It never sends anything. It drafts each email for you to review, opens it in Outlook with everything filled in, and you press Send yourself.

## What it does

- **Import** a CSV or Excel list (Apollo exports map automatically), with duplicate detection by email, LinkedIn profile, or name + company.
- **Score** every contact 0-100 with reasons (seniority, function, industry fit, evidence in your notes). Hot 70+, Warm 45-69, Cold below.
- **Today** screen: first emails (best score first, inside your daily cap), follow-ups that are due, LinkedIn requests, and open replies.
- **Draft** emails with built-in templates (free, no key) or with Gemini / Groq (free tiers) or Claude (paid).
- **Open in Outlook** with To, CC, Subject and Body pre-filled. Your manager is CC'd on first emails only.
- **Follow-ups** stay in the same thread ("Re: ..."), use a new angle each time, and stop the moment someone replies, bounces or opts out.
- **AI research** (needs a free Gemini key, or Claude): search the public web for a contact's company (open roles, funding, expansion, leadership changes, news) and get dated facts with source links. Or copy a LinkedIn post, profile or job ad and paste it in; the AI pulls out the facts and the opportunity. You tick the facts you trust; only those go into the research notes, and "Add to notes and write the email" rewrites the draft around them. "Research companies" on Today does every company on the tab, one search per company, shared with colleagues at that company for 14 days.
- **Accounts**: one row per company with its contacts, emails sent, replies, next follow-up, latest activity and AI research. When anyone at a company replies, everyone else there is paused (Settings can turn this off); resume from Accounts or the contact panel.
- **Target companies**: best-fit and good-fit industries in Settings drive the score (seniority 25, function 20, industry 20, buying signal 25, contact quality 10).
- **Send from Outlook in bulk** (optional): connect a Microsoft 365 account in Settings, approve drafts in the compact review list, then Send approved. Emails go out from your Outlook in Aptos 11 with CC on first emails, follow-ups reply inside the same thread, and replies, bounces and out-of-office messages are picked up automatically while the app is open. Needs a one-time app registration in Microsoft Entra (Client ID + tenant; SPA redirect URI `<your address>/redirect.html`; delegated Mail.Send, Mail.ReadWrite, User.Read).
- **Send from Gmail in bulk** (optional): in Settings choose Gmail under "Send in bulk from" and press Connect Gmail. Same flow as Outlook: approve, Send approved, CC on first emails, follow-ups inside the same thread, replies and bounces found automatically. Uses the same Google OAuth client ID as Sign in with Google; in that Google Cloud project turn on the **Gmail API**, keep the site under Authorized JavaScript origins, and add each sending address as a **test user** on the OAuth consent screen (scopes `gmail.send` and `gmail.readonly`). Google's browser sign-in lasts one hour; after that the next send or reply check opens a short pop-up to renew it.
- **Company by company**: first emails finish every contact at one company before starting the next.
- **Browser extension** (`extension/`): clip the LinkedIn profile, post, company site or news page you are viewing into the matching contact, or add the person as a new contact; then "Pull out the facts" in the app. Needs the server. Install steps in `extension/README.md`.
- **Dashboard**: meetings, replies, rates, funnel, emails per day, results by industry, and which angles get replies.

Everything is stored in your browser on your PC (IndexedDB). There is no server and no account.

## Run it on your PC

```bash
npm install
npm run dev
```

Then open the address it prints (http://localhost:5183).

```bash
npm test        # checks every business rule
npm run build   # creates the dist/ folder for deployment
```

## Accounts and server (recommended)

With the server, data is saved in a PostgreSQL database under each person's account, so it works on any computer and survives clearing the browser. Without it, the same app keeps working browser-only.

**What runs where**
- `server/`: Express API plus the built app in one Node service. PostgreSQL (for example Neon, free) stores users, contacts, activities, drafts and settings; tables are created on first start. AI keys are never sent to the server.
- On start the app checks `/api/health`: on the server it asks you to sign in; anywhere else it uses the browser.

**Deploy on Render (free)**
1. Create a free PostgreSQL database on [Neon](https://neon.tech) (or Supabase). Copy its connection string (`postgresql://...?sslmode=require`).
2. On Render: New, Web Service, this repository. Build `npm install && npm run build`, start `npm start`, health check `/api/health`. Or New, Blueprint, which reads `render.yaml`.
3. Environment: `DATABASE_URL` (the PostgreSQL connection string), `JWT_SECRET` (a long random string), `ALLOWED_EMAILS` (comma-separated emails allowed to sign up; empty means anyone).
4. Open the service address, create your account, and click "Move my data" if old browser data is offered. That only works in the same browser and address the data was saved in; otherwise restore a backup file in Settings.
5. Outlook: add `<service address>/redirect.html` as an SPA redirect URI in the Entra app registration.
6. Sign in with Google (optional): in Google Cloud Console create an OAuth client ID of type Web application, add the service address under Authorized JavaScript origins, and set `GOOGLE_CLIENT_ID` on the server. The server checks every Google sign-in with Google and still applies `ALLOWED_EMAILS`.

Render's free web services sleep when idle; the first visit after a pause can take up to a minute.

**Run it locally**

```bash
npm run build && npm run dev:server
```

Opens on http://localhost:8080 with a throwaway in-process PostgreSQL (PGlite); nothing to install. `npm run dev -- --mode api` runs the live-reloading app against it. `npm run test:server` runs the server tests twice: directly on PGlite, and through `pg` (the production driver).

## Deploy for free

**Netlify Drop (no account setup, 1 minute)**

1. Run `npm run build`.
2. Open https://app.netlify.com/drop and drag the `dist` folder onto the page.
3. Bookmark the address it gives you.

**Vercel from GitHub**

1. Push this folder to a GitHub repository.
2. On https://vercel.com choose "Add New Project", pick the repository, keep the detected Vite settings, and deploy.

**Render from GitHub**

1. On https://dashboard.render.com choose "New" then "Static Site" and pick the repository.
2. Build command `npm install && npm run build`, publish directory `dist`. (`render.yaml` is included, so "New" then "Blueprint" fills these in for you.)

`netlify.toml` is included, so connecting the repository to Netlify also works with no settings.

Note: your data is tied to the browser *and* the web address. If you move from localhost to the deployed address, download a backup in Settings first and restore it at the new address.

## First-time setup

1. **Settings**: enter your name, title, your manager's email (for CC), and choose your mail app (Outlook on the web for a work account is the default).
2. Check the follow-up gaps (default 3, 5, 7 days), the daily cap (default 40) and the company pitch.
3. Optional: pick an AI provider and paste a free key, then press **Test**. Without a key the built-in templates are used.
4. **Import**: press "Load example contacts" to try it with 10 made-up people, or upload your own list.

## Daily routine

1. Open **Today**. Log any replies or bounces from Outlook using the search box at the top.
2. **Follow-ups due**: press "Draft all", review each one, "Open in Outlook", send, then "I sent it".
3. **First emails**: same again. Add research notes to hot contacts first for better emails.
4. **LinkedIn**: copy the note, open the profile, send the request, press "Request sent".
5. **Replies**: answer, and press "Meeting booked" when one lands.
6. Once a week: Settings -> Download backup.

## Free-tier limits

| Provider | Cost | Typical free limit | Pacing used by "Draft all" |
| --- | --- | --- | --- |
| Built-in templates | Free, no key | None | Instant |
| Google Gemini (`gemini-3.5-flash-lite`) | Free tier | Roughly 10 requests a minute and a few hundred a day | 6.5 seconds between drafts |
| Groq (`openai/gpt-oss-120b`) | Free tier | Roughly 30 requests a minute and about 1,000 a day | 2.5 seconds between drafts |
| OpenAI (`gpt-6.2-sol`) | Paid per use; web search $10 per 1,000 searches plus tokens | Depends on your account | 1 second between drafts |
| Anthropic Claude | Paid per use | Depends on your plan | 1.2 seconds between drafts |

Limits change; check the provider's page. If you hit one, the app tells you in plain words and stops the batch. Model names are editable in Settings.

About AI research:

- The app never logs in to LinkedIn or reads LinkedIn pages by itself. LinkedIn does not allow automated access (Premium included), and doing it can get an account restricted. Use LinkedIn yourself, then paste what you find.
- Web search on Gemini uses "Grounding with Google Search". Google's pages did not state the free allowance clearly when this was built (Nov 2026), and `gemini-2.5-flash` was retired on 1 Dec 2026 (the default is now `gemini-3.5-flash-lite`). Check your limits in Google AI Studio, and change the model name in Settings if needed.
- Claude's web search is billed per search on top of tokens.
- The AI can be wrong. Every fact shows its source; open it before you rely on it.

Other limits to know:

- Data lives in one browser on one PC. Clearing browser data deletes it. Take backups.
- API keys are stored in your browser and sent straight to the provider. Do not use this on a shared PC with a paid key.
- The app cannot see your mailbox. You tell it what you sent and who replied.
- Very long emails can exceed the length Outlook accepts in a link. Use "Copy body" if the body arrives cut off.

## Upgrade path

When the free version is paying for itself:

1. **Supabase** (free tier to start): move storage from the browser to a hosted database so data survives a PC change and can be shared with a team. Only `src/lib/db.js` changes.
2. **Microsoft Graph** with `Mail.Send` and `Mail.ReadWrite`: create real drafts in Outlook, and detect replies and bounces automatically instead of logging them by hand. These permissions need approval from your IT admin (Entra ID app registration and admin consent).
3. **Claude API** for higher-quality drafts, called from a small server so the key is not in the browser.
4. **Research automation**: fill research notes from company career pages, news and funding announcements, so the evidence check is done before you open the card.

The business rules are all in `src/lib/logic.js` as plain functions with no browser dependencies, so they can move to a server unchanged.
