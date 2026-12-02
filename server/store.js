// PostgreSQL storage. The only server file that writes SQL.
// Records are stored as JSONB documents (the same shapes the app already uses), keyed by
// owner + the app's numeric id, so the browser code and the rules do not change.
//
// `sql` is any object with query(text, params) -> { rows } and tx(fn): node-postgres in
// production (Neon, Supabase, any Postgres) and PGlite in tests and local runs.

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL DEFAULT '',
  password_hash text NOT NULL DEFAULT '',
  google_id text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS settings (
  owner uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS contacts (
  owner uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id integer NOT NULL,
  data jsonb NOT NULL,
  PRIMARY KEY (owner, id)
);
CREATE TABLE IF NOT EXISTS activities (
  owner uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id integer NOT NULL,
  contact_id integer,
  data jsonb NOT NULL,
  PRIMARY KEY (owner, id)
);
CREATE INDEX IF NOT EXISTS activities_contact ON activities (owner, contact_id);
CREATE TABLE IF NOT EXISTS drafts (
  owner uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key text NOT NULL,
  data jsonb NOT NULL,
  PRIMARY KEY (owner, key)
);
CREATE TABLE IF NOT EXISTS counters (
  owner uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  seq integer NOT NULL DEFAULT 0,
  PRIMARY KEY (owner, name)
);
`;

/** Wrap node-postgres (Pool) in the small interface the store uses. */
export function fromPool(pool) {
  return {
    query: (text, params) => pool.query(text, params),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({ query: (t, p) => client.query(t, p) });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    },
  };
}

/** Wrap PGlite (in-process Postgres) in the same interface. */
export function fromPGlite(db) {
  return {
    query: (text, params) => db.query(text, params),
    tx: (fn) => db.transaction((t) => fn({ query: (x, p) => t.query(x, p) })),
  };
}

// node-postgres can't split multi-statement text with params, so run the schema one statement at a time.
export async function migrate(sql) {
  for (const stmt of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) await sql.query(stmt);
}

const j = (v) => JSON.stringify(v ?? null);
const userRow = (r) => r && ({ id: r.id, email: r.email, name: r.name, passwordHash: r.password_hash, googleId: r.google_id });

export function createStore(sql) {
  const reserve = async (q, owner, name, n) => {
    if (n <= 0) return [];
    const { rows } = await q.query(
      `INSERT INTO counters (owner, name, seq) VALUES ($1, $2, $3)
       ON CONFLICT (owner, name) DO UPDATE SET seq = counters.seq + EXCLUDED.seq RETURNING seq`, [owner, name, n]);
    const top = rows[0].seq;
    return Array.from({ length: n }, (_, i) => top - n + 1 + i);
  };
  const insertActs = (q, owner, acts) => acts.length && q.query(
    `INSERT INTO activities (owner, id, contact_id, data)
     SELECT $1, (x->>'id')::int, NULLIF(x->>'contactId', '')::int, x FROM jsonb_array_elements($2::jsonb) x`, [owner, j(acts)]);

  return {
    /* users */
    async createUser({ email, name = '', passwordHash = '', googleId = '' }) {
      const { rows } = await sql.query(
        'INSERT INTO users (email, name, password_hash, google_id) VALUES ($1, $2, $3, $4) RETURNING *', [email, name, passwordHash, googleId]);
      return userRow(rows[0]);
    },
    async userByEmail(email) { return userRow((await sql.query('SELECT * FROM users WHERE email = $1', [email])).rows[0]); },
    async userById(id) {
      if (!/^[0-9a-f-]{36}$/i.test(String(id))) return null;
      return userRow((await sql.query('SELECT * FROM users WHERE id = $1', [id])).rows[0]);
    },
    async setGoogleId(id, googleId) { await sql.query('UPDATE users SET google_id = $2 WHERE id = $1', [id, googleId]); },

    /* settings */
    async getSettings(owner) { return (await sql.query('SELECT data FROM settings WHERE owner = $1', [owner])).rows[0]?.data || null; },
    async putSettings(owner, data) {
      await sql.query('INSERT INTO settings (owner, data) VALUES ($1, $2::jsonb) ON CONFLICT (owner) DO UPDATE SET data = EXCLUDED.data', [owner, j(data)]);
    },

    /* contacts + activities */
    async listContacts(owner) { return (await sql.query('SELECT data FROM contacts WHERE owner = $1 ORDER BY id', [owner])).rows.map((r) => r.data); },
    async getContact(owner, id) { return (await sql.query('SELECT data FROM contacts WHERE owner = $1 AND id = $2', [owner, id])).rows[0]?.data || null; },
    async listActivities(owner) { return (await sql.query('SELECT data FROM activities WHERE owner = $1 ORDER BY id', [owner])).rows.map((r) => r.data); },

    /** Add contacts and the activities built for them (given their new ids). Returns the ids. */
    addContacts(owner, contacts, activitiesFor) {
      return sql.tx(async (q) => {
        const ids = await reserve(q, owner, 'contacts', contacts.length);
        const docs = contacts.map((c, i) => ({ ...c, id: ids[i] }));
        if (docs.length) {
          await q.query(`INSERT INTO contacts (owner, id, data) SELECT $1, (x->>'id')::int, x FROM jsonb_array_elements($2::jsonb) x`, [owner, j(docs)]);
        }
        const acts = activitiesFor(docs);
        const actIds = await reserve(q, owner, 'activities', acts.length);
        await insertActs(q, owner, acts.map((a, i) => ({ ...a, id: actIds[i] })));
        return ids;
      });
    },

    /** Replace one contact and add the activities a rule produced. False when the contact is not this user's. */
    saveContact(owner, id, contact, activities) {
      return sql.tx(async (q) => {
        const r = await q.query('UPDATE contacts SET data = $3::jsonb WHERE owner = $1 AND id = $2', [owner, id, j({ ...contact, id })]);
        if (!r.rowCount && !r.affectedRows) return false;
        const actIds = await reserve(q, owner, 'activities', activities.length);
        await insertActs(q, owner, activities.map((a, i) => ({ ...a, contactId: id, id: actIds[i] })));
        return true;
      });
    },

    deleteContacts(owner, ids) {
      const keys = ids.flatMap((id) => [`${id}:email`, `${id}:li`]);
      return sql.tx(async (q) => {
        await q.query('DELETE FROM contacts WHERE owner = $1 AND id = ANY($2::int[])', [owner, ids]);
        await q.query('DELETE FROM activities WHERE owner = $1 AND contact_id = ANY($2::int[])', [owner, ids]);
        await q.query('DELETE FROM drafts WHERE owner = $1 AND key = ANY($2::text[])', [owner, keys]);
      });
    },

    /* drafts */
    async listDrafts(owner) { return (await sql.query('SELECT data FROM drafts WHERE owner = $1', [owner])).rows.map((r) => r.data); },
    async putDraft(owner, key, draft) {
      await sql.query('INSERT INTO drafts (owner, key, data) VALUES ($1, $2, $3::jsonb) ON CONFLICT (owner, key) DO UPDATE SET data = EXCLUDED.data', [owner, key, j({ ...draft, key })]);
    },
    async deleteDraft(owner, key) { await sql.query('DELETE FROM drafts WHERE owner = $1 AND key = $2', [owner, key]); },

    /** Replace all of a user's data (restore / move from the browser). */
    replaceAll(owner, { contacts = [], activities = [], drafts = [], settings = null }) {
      return sql.tx(async (q) => {
        for (const t of ['contacts', 'activities', 'drafts']) await q.query(`DELETE FROM ${t} WHERE owner = $1`, [owner]);
        if (contacts.length) await q.query(`INSERT INTO contacts (owner, id, data) SELECT $1, (x->>'id')::int, x FROM jsonb_array_elements($2::jsonb) x`, [owner, j(contacts)]);
        await insertActs(q, owner, activities);
        if (drafts.length) await q.query(`INSERT INTO drafts (owner, key, data) SELECT $1, x->>'key', x FROM jsonb_array_elements($2::jsonb) x`, [owner, j(drafts)]);
        if (settings) await q.query('INSERT INTO settings (owner, data) VALUES ($1, $2::jsonb) ON CONFLICT (owner) DO UPDATE SET data = EXCLUDED.data', [owner, j(settings)]);
        // Keep new ids above everything restored.
        for (const [name, list] of [['contacts', contacts], ['activities', activities]]) {
          const top = Math.max(0, ...list.map((x) => Number(x.id) || 0));
          await q.query(`INSERT INTO counters (owner, name, seq) VALUES ($1, $2, $3)
            ON CONFLICT (owner, name) DO UPDATE SET seq = GREATEST(counters.seq, EXCLUDED.seq)`, [owner, name, top]);
        }
      });
    },

    /** Delete everything a user has (keeps the account). */
    wipe(owner, freshSettings) {
      return sql.tx(async (q) => {
        for (const t of ['contacts', 'activities', 'drafts', 'settings']) await q.query(`DELETE FROM ${t} WHERE owner = $1`, [owner]);
        await q.query('INSERT INTO settings (owner, data) VALUES ($1, $2::jsonb)', [owner, j(freshSettings)]);
      });
    },
  };
}
