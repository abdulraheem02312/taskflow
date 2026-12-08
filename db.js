// Database: Supabase Postgres (connection string in DATABASE_URL in .env).
// Works like the old SQLite version, except every call returns a promise:
//   await db.prepare('SELECT * FROM users WHERE id = ?').get(id)    -> one row or undefined
//   await db.prepare('SELECT ...').all(a, b)                         -> array of rows
//   await db.prepare('INSERT ...').run(a, b)                         -> { lastInsertRowid, changes }
// `?` placeholders are turned into Postgres' $1, $2, ... automatically.
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import pg from 'pg';

let url = process.env.DATABASE_URL || '';
if (!url || url.includes('[YOUR-PASSWORD]')) {
  console.error('DATABASE_URL in .env is missing or still has [YOUR-PASSWORD] in it. Put your Supabase database password there.');
  process.exit(1);
}

// On Vercel every instance is its own small server, and many can run at once. Supabase's
// session pooler (port 5432) allows only 15 connections in total, so those instances ran out
// of them. Its transaction pooler (port 6543) shares connections between many clients, so
// Vercel uses that one, with a small pool that lets idle connections go quickly.
const ON_VERCEL = !!process.env.VERCEL;
if (ON_VERCEL) url = url.replace(/(\.pooler\.supabase\.com):5432\b/, '$1:6543');

// COUNT(*) and bigint columns arrive as strings by default; the app expects numbers
pg.types.setTypeParser(20, (value) => Number.parseInt(value, 10));

// Supabase needs SSL. Its certificate is signed by Supabase's own authority, which
// Node doesn't know, so the connection is encrypted without checking the certificate.
// Idle connections stay open for 5 minutes (pg's default is 10 seconds). Opening a new
// SSL connection to Supabase takes over a second, which made the first requests after a
// quiet moment (for example a live update refetch) slow.
const pool = new pg.Pool({
  connectionString: url,
  max: ON_VERCEL ? 3 : 5,
  idleTimeoutMillis: ON_VERCEL ? 10 * 1000 : 5 * 60 * 1000,
  ssl: { rejectUnauthorized: false },
});
pool.on('error', (err) => console.error('Database connection error:', err.message));

// "Today" in SQL means today where this server runs, like SQLite's 'localtime' did.
// Use ${TODAY} inside SQL strings (the time zone name is checked, so it's safe to put in SQL).
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const TODAY = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(timeZone) ? `local_today('${timeZone}')` : "local_today('UTC')";

// Inside transaction(), every query runs on the transaction's own connection
const txClient = new AsyncLocalStorage();
const conn = () => txClient.getStore() || pool;

// Tables with an `id` column: an INSERT into them reports the new id (lastInsertRowid)
const ID_TABLES = new Set(['users', 'projects', 'sections', 'tasks', 'subtasks', 'tags', 'project_invites', 'comments',
  'notifications', 'attachments', 'status_updates', 'portfolios', 'goals', 'rules']);

// `?` -> $1, $2, ... (skipping anything inside '...' strings)
function toPg(sql) {
  let n = 0;
  let out = '';
  let inString = false;
  for (const ch of sql) {
    if (ch === "'") inString = !inString;
    out += ch === '?' && !inString ? `$${++n}` : ch;
  }
  const table = /^\s*INSERT\s+INTO\s+(\w+)/i.exec(out)?.[1];
  if (table && ID_TABLES.has(table) && !/\bRETURNING\b/i.test(out)) out += ' RETURNING id';
  return out;
}

// An id like "abc" or "99999999999" in a URL is simply "not found", like it was with SQLite
const BAD_INPUT = new Set(['22P02', '22003']);

async function query(sql, params) {
  try {
    return await conn().query(sql, params.map((p) => (p === undefined ? null : p)));
  } catch (err) {
    if (BAD_INPUT.has(err.code) && !txClient.getStore()) return { rows: [], rowCount: 0 };
    throw err;
  }
}

function prepare(sql) {
  const text = toPg(sql);
  return {
    get: async (...params) => (await query(text, params)).rows[0],
    all: async (...params) => (await query(text, params)).rows,
    run: async (...params) => {
      const result = await query(text, params);
      return { lastInsertRowid: result.rows[0]?.id, changes: result.rowCount };
    },
  };
}

// Run fn's queries all-or-nothing. Nested calls join the outer transaction.
export async function transaction(fn) {
  if (txClient.getStore()) return fn();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await txClient.run(client, fn);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Run fn (and everything it starts later) outside any open transaction, for
// fire-and-forget work that must not use a transaction connection after it is released
export function outsideTransaction(fn) {
  return txClient.exit(fn);
}

// Create or update the tables (safe to run every start). Two servers starting at the
// same moment (two Vercel instances waking up together) would both replace the same
// functions and Postgres stops one with "tuple concurrently updated", so a lock makes
// the second one wait until the first is done.
{
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(424242)');
    await client.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const db = { prepare, transaction, pool };
export default db;
