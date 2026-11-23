import { createPrismaClient } from '@apartment-hunter/db';
import { PgBoss } from 'pg-boss';
import { startApplier } from './apply/apply.js';
import { startCleanup } from './cleanup/cleanup.js';
import { loadRootEnv } from './env.js';
import { startMatcher } from './matching/matcher.js';
import { startScheduler } from './scheduler/scheduler.js';
import { startupMessage } from './startup.js';

loadRootEnv();
console.log(`[worker] ${startupMessage()}`);

const db = createPrismaClient();
// pg-boss keeps its tables in the `pgboss` schema of the same database.
const boss = new PgBoss({ connectionString: process.env.DATABASE_URL, schema: 'pgboss' });
boss.on('error', (error) => console.error('[worker] pg-boss error:', error.message));

await boss.start();
await startScheduler(boss, db);
await startMatcher(boss, db);
await startCleanup(boss, db);
await startApplier(boss, db);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`[worker] ${signal} received, finishing the running crawl and shutting down`);
  await boss.stop({ graceful: true, timeout: 30_000 }).catch(() => undefined);
  await db.$disconnect().catch(() => undefined);
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
