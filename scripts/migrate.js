/**
 * Standalone SQL migration runner for Zulu Jewels (PostgreSQL).
 * Runs all pending migrations from ./drizzle using DATABASE_URL.
 * Uses a PostgreSQL advisory lock so concurrent replicas cannot race,
 * and retries transient connection failures during container startup.
 * Safe to run in CI/CD or container startup — zero devDependencies required.
 */
const { Pool } = require('pg');
const { drizzle } = require('drizzle-orm/node-postgres');
const { migrate } = require('drizzle-orm/node-postgres/migrator');
const path = require('path');
const fs = require('fs');

const MIGRATION_LOCK_ID = 827364519; // Fixed advisory lock key for zulu_jewels migrations
const MAX_CONNECT_ATTEMPTS = Number(process.env.DB_MIGRATE_MAX_RETRIES || 10);
const RETRY_DELAY_MS = Number(process.env.DB_MIGRATE_RETRY_DELAY_MS || 2000);
const TRANSIENT_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  '57P03', // cannot_connect_now (database system is starting up)
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08006', // connection_failure
]);

// Load .env locally if present and DATABASE_URL not already set
if (!process.env.DATABASE_URL) {
  const envPath = path.join(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
      }
    }
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientConnectError(err) {
  const code = err?.code || err?.cause?.code;
  return Boolean(code && TRANSIENT_ERROR_CODES.has(String(code)));
}

async function connectWithRetry(pool) {
  for (let attempt = 1; attempt <= MAX_CONNECT_ATTEMPTS; attempt++) {
    try {
      return await pool.connect();
    } catch (err) {
      if (!isTransientConnectError(err) || attempt === MAX_CONNECT_ATTEMPTS) {
        throw err;
      }
      console.warn(
        `[migrate] Database not ready (attempt ${attempt}/${MAX_CONNECT_ATTEMPTS}: ${err.code || err.message}). Retrying in ${RETRY_DELAY_MS}ms...`
      );
      await sleep(RETRY_DELAY_MS);
    }
  }
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('[migrate] DATABASE_URL environment variable is required.');
  }

  const useSsl =
    process.env.DATABASE_SSL === 'true' || connectionString.includes('sslmode=require');

  const pool = new Pool({
    connectionString,
    max: 1,
    ...(useSsl
      ? { ssl: { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' } }
      : {}),
  });

  const migrationsFolder = path.join(__dirname, '..', 'drizzle');
  let client;
  let lockAcquired = false;

  try {
    client = await connectWithRetry(pool);
    console.log('[migrate] Acquiring PostgreSQL migration advisory lock...');
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    lockAcquired = true;

    console.log('[migrate] Applying Drizzle PostgreSQL migrations...');
    const db = drizzle(client);
    await migrate(db, { migrationsFolder });
    console.log('[migrate] All migrations applied successfully.');
  } finally {
    if (client) {
      if (lockAcquired) {
        try {
          await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]);
        } catch (unlockErr) {
          console.warn('[migrate] Failed to release advisory lock cleanly:', unlockErr.message);
        }
      }
      client.release();
    }
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[migrate] Migration failed:', err);
  process.exit(1);
});
