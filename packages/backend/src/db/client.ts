import path from 'path';
import dotenv from 'dotenv';
import { Pool, types } from 'pg';
import { log } from '../lib/logger';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

// BIGINT (int8) and NUMERIC come back from pg as strings by default; expose them as JS numbers.
types.setTypeParser(20, (v: string) => parseInt(v, 10));     // INT8
types.setTypeParser(1700, (v: string) => parseFloat(v));     // NUMERIC

// Strip SSL-related query params that conflict with pg's own ssl option,
// then force ssl: { rejectUnauthorized: false } so Neon pooler connections work.
function buildConnectionString(raw: string): string {
  const url = new URL(raw);
  url.searchParams.delete('sslmode');
  url.searchParams.delete('channel_binding');
  return url.toString();
}

const connectionString = buildConnectionString(process.env.DATABASE_URL!);

export const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
});

// Idle clients that error (e.g. Neon closing a connection) must not crash the process.
pool.on('error', (err: Error) => {
  log.error('DB', err.message);
});
