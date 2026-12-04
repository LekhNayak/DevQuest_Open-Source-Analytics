// Dedicated worker process entrypoint (dev: `npm run dev:worker`, prod: `node dist/worker.js`).
// Runs the BullMQ workers + maintenance schedulers; the API process only produces jobs.
import path from 'path';
import dotenv from 'dotenv';
// From both src/ and dist/ this resolves to the repo-root .env
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import { startWorkers } from './workers';
import { closeQueues } from './queues/queues';
import { pool } from './db/client';
import { log } from './lib/logger';

process.on('unhandledRejection', (reason) => {
  log.error('WORKER', `unhandledRejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`);
});
// Process state is undefined after an uncaught exception: log it and let the supervisor restart us.
process.on('uncaughtException', (err) => {
  log.error('WORKER', `uncaughtException: ${err.stack ?? err.message}`);
  process.exit(1);
});

async function main(): Promise<void> {
  const workers = await startWorkers();
  log.server('Worker process ready');

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.server(`${signal} received — draining workers`);

    // Hard stop if an in-flight job refuses to finish; BullMQ will mark it stalled and retry it.
    const force = setTimeout(() => {
      log.error('WORKER', 'Graceful shutdown timed out — forcing exit');
      process.exit(1);
    }, 30_000);
    force.unref();

    try {
      await workers.close();
      await closeQueues();
      await pool.end();
    } catch (err) {
      log.error('WORKER', `Error during shutdown: ${err instanceof Error ? err.message : String(err)}`);
    }
    process.exit(0);
  };

  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
  process.on('SIGINT',  () => { void shutdown('SIGINT'); });
}

main().catch((err) => {
  log.error('WORKER', `Failed to start: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  process.exit(1);
});
