// Local try-out: the real server with a throwaway in-memory MongoDB. Data is lost when it stops.
// Run: npm run build && npm run dev:server   (then open http://localhost:8080)

import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { createApp } from './app.js';

const mongo = await MongoMemoryServer.create();
await mongoose.connect(mongo.getUri());
const port = Number(process.env.PORT) || 8080;
createApp({ jwtSecret: 'local-dev-secret-not-for-production' }).listen(port, () => {
  console.log(`Outreach Copilot (local, in-memory database) on http://localhost:${port}`);
});
