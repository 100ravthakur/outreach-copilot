// Storage. The rest of the app only imports this file.
// On the Outreach Copilot server, data lives in your account (MongoDB);
// anywhere else (static hosting, plain dev server), it lives in this browser (IndexedDB).

import * as local from './localdb.js';
import * as remote from './remotedb.js';

let impl = local;
let mode = 'local';

/** Pick where data lives. Call once before anything else. */
export async function initStorage() {
  mode = (await remote.detect()) ? 'server' : 'local';
  impl = mode === 'server' ? remote : local;
  return mode;
}
export const storageMode = () => mode;
export { local as localStore, remote as account };

export const loadAll = (...a) => impl.loadAll(...a);
export const getSettings = (...a) => impl.getSettings(...a);
export const saveSettings = (...a) => impl.saveSettings(...a);
export const getContact = (...a) => impl.getContact(...a);
export const allContacts = (...a) => impl.allContacts(...a);
export const allActivities = (...a) => impl.allActivities(...a);
export const addContacts = (...a) => impl.addContacts(...a);
export const commit = (...a) => impl.commit(...a);
export const deleteContacts = (...a) => impl.deleteContacts(...a);
export const draftKey = (contactId, type = 'email') => `${contactId}:${type}`;
export const putDraft = (...a) => impl.putDraft(...a);
export const deleteDraft = (...a) => impl.deleteDraft(...a);
export const exportBackup = (...a) => impl.exportBackup(...a);
export const restoreBackup = (...a) => impl.restoreBackup(...a);
export const deleteAll = (...a) => impl.deleteAll(...a);
