import pg from 'pg';

const { Pool } = pg;

const globalPools = globalThis;

function buildPoolConfig(connectionString) {
  if (!connectionString) return null;
  let normalized = connectionString;
  try {
    const parsed = new URL(connectionString);
    // Ensure Supavisor transaction pooler runs on port 6543 when SUPABASE_USE_POOLER is enabled
    if (process.env.PG_FORCE_POOLER_PORT === '6543' && parsed.port === '5432') {
      parsed.port = '6543';
    }
    normalized = parsed.toString();
  } catch {
    // Keep original connection string if not standard URL
  }

  return {
    connectionString: normalized,
    // Supavisor transaction pooling (port 6543) does not support prepared statements
    max: Math.max(2, Math.min(20, Number(process.env.PG_POOL_MAX) || 10)),
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 4_000,
    statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS) || 5_000,
    ssl: normalized.includes('localhost') || normalized.includes('127.0.0.1')
      ? false
      : { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED === 'true' },
  };
}

export function getPrimaryPool() {
  if (globalPools.__kartPrimaryPool) return globalPools.__kartPrimaryPool;
  const url = process.env.DATABASE_POOLER_URL || process.env.DATABASE_URL || '';
  const config = buildPoolConfig(url);
  if (!config) return null;
  const pool = new Pool(config);
  pool.on('error', (err) => console.error('[pg:primary] Pool error:', err?.message || err));
  globalPools.__kartPrimaryPool = pool;
  return pool;
}

export function getReadPool() {
  if (globalPools.__kartReadPool) return globalPools.__kartReadPool;
  const url =
    process.env.DATABASE_READ_REPLICA_URL ||
    process.env.DATABASE_POOLER_URL ||
    process.env.DATABASE_URL ||
    '';
  const config = buildPoolConfig(url);
  if (!config) return null;
  const pool = new Pool(config);
  pool.on('error', (err) => console.error('[pg:replica] Pool error:', err?.message || err));
  globalPools.__kartReadPool = pool;
  return pool;
}

/**
 * Executes an unnamed (prepare: false safe) SQL query against Supavisor Primary.
 */
export async function queryPrimary(text, params = []) {
  const pool = getPrimaryPool();
  if (!pool) {
    throw new Error('Primary PostgreSQL pooler URL is not configured');
  }
  return pool.query({ text, values: params });
}

/**
 * Executes an unnamed read query against the Read Replica pooler.
 */
export async function queryReplica(text, params = []) {
  const pool = getReadPool();
  if (!pool) {
    throw new Error('Read replica PostgreSQL pooler URL is not configured');
  }
  return pool.query({ text, values: params });
}

export async function withTransaction(fn, { isolationLevel = 'READ COMMITTED' } = {}) {
  const pool = getPrimaryPool();
  if (!pool) {
    throw new Error('Primary PostgreSQL pooler URL is not configured');
  }
  const client = await pool.connect();
  try {
    await client.query(`BEGIN ISOLATION LEVEL ${isolationLevel}`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function isPoolerConfigured() {
  return Boolean(process.env.DATABASE_POOLER_URL || process.env.DATABASE_URL);
}
