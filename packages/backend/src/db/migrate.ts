import path from 'path';
import dotenv from 'dotenv';
import fs from 'fs';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

import { pool } from './client';

// Works from both src/db (ts-node) and dist/db (compiled): the .sql files must sit in a
// `migrations` folder next to this file. The Docker build copies them into dist/db/migrations.
const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

function describeError(err: unknown): string {
  if (err instanceof Error) {
    const pgErr = err as Error & { detail?: string; hint?: string; position?: string; where?: string };
    return [
      err.message,
      pgErr.detail   ? `detail: ${pgErr.detail}`     : null,
      pgErr.hint     ? `hint: ${pgErr.hint}`         : null,
      pgErr.position ? `position: ${pgErr.position}` : null,
      pgErr.where    ? `where: ${pgErr.where}`       : null,
    ].filter(Boolean).join('\n  ');
  }
  return String(err);
}

async function migrate(): Promise<void> {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error(
      `Migrations directory not found: ${MIGRATIONS_DIR}. ` +
      'If running the compiled build, copy src/db/migrations into dist/db/migrations.',
    );
  }

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  if (files.length === 0) {
    throw new Error(`No .sql migration files found in ${MIGRATIONS_DIR}`);
  }

  const client = await pool.connect();
  let currentFile: string | null = null;

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id        SERIAL PRIMARY KEY,
        filename  VARCHAR(255) UNIQUE NOT NULL,
        run_at    TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    let applied = 0;

    for (const file of files) {
      currentFile = file;

      const { rowCount } = await client.query(
        'SELECT 1 FROM _migrations WHERE filename = $1',
        [file],
      );

      if (rowCount && rowCount > 0) {
        console.log(`  skipped  ${file}`);
        continue;
      }

      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');

      // Each file runs in its own transaction: it either fully applies or not at all.
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO _migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackErr) {
          console.error(`ROLLBACK failed after error in ${file}:`, describeError(rollbackErr));
        }
        throw err;
      }

      applied += 1;
      console.log(`  applied  ${file}`);
    }

    currentFile = null;
    console.log(`\nMigrations complete (${applied} applied, ${files.length - applied} skipped).`);
  } catch (err) {
    console.error(
      `\nMigration FAILED${currentFile ? ` in ${currentFile}` : ''}:\n  ${describeError(err)}`,
    );
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch((err) => {
  console.error(`\nMigration FAILED before start:\n  ${describeError(err)}`);
  process.exitCode = 1;
  pool.end().catch(() => undefined);
});
