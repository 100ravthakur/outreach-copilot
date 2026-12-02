// Local try-out: the real server with a throwaway in-process PostgreSQL (PGlite). Data is lost when it stops.
// Run: npm run build && npm run dev:server   (then open http://localhost:8080)
// Also serves the browser extension's popup at /extension-preview/popup.html, for testing it outside Chrome.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from './app.js';
import { createStore, fromPGlite, migrate } from './store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const sql = fromPGlite(new PGlite());
await migrate(sql);
const port = Number(process.env.PORT) || 8080;

const outer = express();
outer.use('/extension-preview', express.static(path.join(here, '..', 'extension')));
outer.use(createApp({ store: createStore(sql), jwtSecret: 'local-dev-secret-not-for-production', googleClientId: process.env.GOOGLE_CLIENT_ID || '' }));
outer.listen(port, () => console.log(`Outreach Copilot (local, in-memory PostgreSQL) on http://localhost:${port}`));
