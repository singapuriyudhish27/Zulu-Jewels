import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '@/db/schema';

const globalForPg = globalThis;

function getPool() {
  if (globalForPg.__zuluPgPool) {
    return globalForPg.__zuluPgPool;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('[DB] DATABASE_URL environment variable is not set. Add it to your .env file.');
  }

  const useSsl =
    process.env.DATABASE_SSL === 'true' ||
    connectionString.includes('sslmode=require');

  const pool = new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || 10),
    min: Number(process.env.PG_POOL_MIN || 1),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ...(useSsl ? { ssl: { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' } } : {}),
  });

  pool.on('error', (err) => {
    console.error('[DB] Unexpected PostgreSQL pool error:', err.message);
  });

  globalForPg.__zuluPgPool = pool;
  return pool;
}

function getDb() {
  if (globalForPg.__zuluDrizzleDb) {
    return globalForPg.__zuluDrizzleDb;
  }
  const instance = drizzle(getPool(), { schema });
  globalForPg.__zuluDrizzleDb = instance;
  return instance;
}

/**
 * Lazily initialized Drizzle ORM instance backed by a singleton pg.Pool.
 * Safe to import during Next.js build without DATABASE_URL connected.
 */
export const db = new Proxy(
  {},
  {
    get(_target, prop) {
      const instance = getDb();
      const value = instance[prop];
      return typeof value === 'function' ? value.bind(instance) : value;
    },
  }
);

/**
 * Verifies connectivity to PostgreSQL and returns the Drizzle instance.
 */
export async function connectDB() {
  const pool = getPool();
  if (!globalForPg.__zuluPgVerified) {
    await pool.query('SELECT 1');
    globalForPg.__zuluPgVerified = true;
  }
  return getDb();
}

export async function checkDBHealth() {
  try {
    const pool = getPool();
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export { getPool };
