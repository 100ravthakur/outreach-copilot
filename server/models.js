// MongoDB collections. Every record belongs to one user (owner); records keep the
// numeric ids the app already uses, so the front end and the rules do not change.

import mongoose from 'mongoose';

const { Schema } = mongoose;
const flexible = { strict: false, versionKey: false, minimize: false };

const userSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, default: '' },
  passwordHash: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
}, { versionKey: false });

const ownedSchema = (extra = {}) => new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  id: { type: Number, required: true },
  ...extra,
}, flexible);

const contactSchema = ownedSchema();
contactSchema.index({ owner: 1, id: 1 }, { unique: true });

const activitySchema = ownedSchema({ contactId: { type: Number, index: true } });
activitySchema.index({ owner: 1, id: 1 }, { unique: true });

const draftSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  key: { type: String, required: true },
}, flexible);
draftSchema.index({ owner: 1, key: 1 }, { unique: true });

const settingsSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  data: { type: Schema.Types.Mixed, default: {} },
}, { versionKey: false, minimize: false });

// Sequential numeric ids per user and collection.
const counterSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, required: true },
  name: { type: String, required: true },
  seq: { type: Number, default: 0 },
}, { versionKey: false });
counterSchema.index({ owner: 1, name: 1 }, { unique: true });

export const User = mongoose.model('User', userSchema);
export const Contact = mongoose.model('Contact', contactSchema);
export const Activity = mongoose.model('Activity', activitySchema);
export const Draft = mongoose.model('Draft', draftSchema);
export const Settings = mongoose.model('Settings', settingsSchema);
export const Counter = mongoose.model('Counter', counterSchema);

/** Reserve n ids for a user's collection; returns them in order. */
export async function nextIds(owner, name, n) {
  if (n <= 0) return [];
  const c = await Counter.findOneAndUpdate({ owner, name }, { $inc: { seq: n } }, { upsert: true, new: true });
  return Array.from({ length: n }, (_, i) => c.seq - n + 1 + i);
}

/** Make sure the counter is at least `atLeast` (after a restore). */
export async function bumpCounter(owner, name, atLeast) {
  await Counter.updateOne({ owner, name }, { $max: { seq: atLeast } }, { upsert: true });
}

/** Strip database fields before sending a record to the app. */
export function clientShape(doc) {
  if (!doc) return doc;
  const { _id, owner, ...rest } = doc; // eslint-disable-line no-unused-vars
  return rest;
}
