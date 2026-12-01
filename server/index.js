// Start the Outreach Copilot server: API + the built app.
// Env: MONGODB_URI (required), JWT_SECRET (required, 16+ chars), ALLOWED_EMAILS (optional, comma separated), PORT.

import mongoose from 'mongoose';
import { createApp } from './app.js';

const { MONGODB_URI, JWT_SECRET, ALLOWED_EMAILS = '', PORT = 8080 } = process.env;
if (!MONGODB_URI) { console.error('Set MONGODB_URI (your MongoDB Atlas connection string).'); process.exit(1); }

await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
const app = createApp({ jwtSecret: JWT_SECRET, allowedEmails: ALLOWED_EMAILS.split(',').map((s) => s.trim()).filter(Boolean) });
app.listen(Number(PORT), () => console.log(`Outreach Copilot server on port ${PORT}`));
