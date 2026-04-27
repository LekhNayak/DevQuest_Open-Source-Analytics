import path from 'path';
import dotenv from 'dotenv';
import { Pool } from 'pg';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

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
