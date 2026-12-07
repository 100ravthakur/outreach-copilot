// Start the Outreach Copilot server: API + the built app.
// Env: DATABASE_URL (required: any PostgreSQL, e.g. Neon or Supabase), JWT_SECRET (required, 16+ chars),
// ALLOWED_EMAILS (optional, comma separated), GOOGLE_CLIENT_ID (optional: Sign in with Google), GMAIL_CLIENT_ID (optional: Connect Gmail), PORT.

import pg from 'pg';
import { createApp } from './app.js';
import { createStore, fromPool, migrate } from './store.js';

const { DATABASE_URL, JWT_SECRET, ALLOWED_EMAILS = '', GOOGLE_CLIENT_ID = '', GMAIL_CLIENT_ID = '398887800896-vtjhgum6ejtgdq2igmk076h6rqieqq16.apps.googleusercontent.com', PORT = 8080 } = process.env;
if (!DATABASE_URL) { console.error('Set DATABASE_URL (your PostgreSQL connection string, e.g. from Neon).'); process.exit(1); }

const local = /@(localhost|127\.0\.0\.1)[:/]/.test(DATABASE_URL);
const pool = new pg.Pool({ connectionString: DATABASE_URL, ssl: local ? false : true, max: 5 });
const sql = fromPool(pool);
await migrate(sql);

const app = createApp({
  store: createStore(sql),
  jwtSecret: JWT_SECRET,
  googleClientId: GOOGLE_CLIENT_ID.trim(),
  // Public OAuth client ID (not a secret) that Connect Gmail uses when Settings leaves the field empty.
  gmailClientId: GMAIL_CLIENT_ID.trim(),
  allowedEmails: ALLOWED_EMAILS.split(',').map((s) => s.trim()).filter(Boolean),
});
app.listen(Number(PORT), () => console.log(`Outreach Copilot server on port ${PORT}`));
