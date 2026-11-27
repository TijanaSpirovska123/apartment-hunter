import type { PrismaClient } from '@apartment-hunter/db';
import type { PgBoss } from 'pg-boss';

/** Owner's decision (2026-11-13): keep crawl history and unseen listings for 5 days. F2.6. */
export const KEEP_DAYS = 5;
export const CLEANUP_QUEUE = 'cleanup';
/** Every night at 03:30 German time. */
export const CLEANUP_CRON = '30 3 * * *';

export interface CleanupResult {
  crawlRuns: number;
  listings: number;
  /** App alerts (no flat) older than KEEP_DAYS that were read. F3.3. */
  alerts: number;
}

/**
 * Deletes crawl runs older than `KEEP_DAYS`, and listings no crawl has seen for `KEEP_DAYS` together with
 * their skipped matches (the cascade). A listing is kept whatever its age when it is still being seen (it
 * would come back as "new" and be notified twice), when any search notified or auto-applied it, when one
 * of its matches has a notification, or when anybody applied to it. Also deletes read app alerts (portal
 * blocked / works again) older than `KEEP_DAYS`; unread ones stay until the owner has seen them.
 */
export async function cleanup(db: PrismaClient, now = new Date()): Promise<CleanupResult> {
  const cutoff = new Date(now.getTime() - KEEP_DAYS * 86_400_000);
  return db.$transaction(async (tx) => {
    const runs = await tx.crawlRun.deleteMany({ where: { startedAt: { lt: cutoff } } });
    const listings = await tx.listing.deleteMany({
      where: {
        lastSeenAt: { lt: cutoff },
        applications: { none: {} },
        favorites: { none: {} },
        matches: {
          none: { OR: [{ decision: { in: ['notify', 'auto_apply'] } }, { notification: { isNot: null } }] },
        },
      },
    });
    const alerts = await tx.notification.deleteMany({
      where: { matchId: null, createdAt: { lt: cutoff }, readAt: { not: null } },
    });
    return { crawlRuns: runs.count, listings: listings.count, alerts: alerts.count };
  });
}

/**
 * Runs `cleanup` every night, and once when the worker starts: on a laptop that is off at night the cron
 * would otherwise rarely fire (pg-boss does not catch up on missed schedules).
 */
export async function startCleanup(boss: PgBoss, db: PrismaClient, log: (m: string) => void = console.log) {
  if (!(await boss.getQueue(CLEANUP_QUEUE))) {
    await boss.createQueue(CLEANUP_QUEUE, { policy: 'stately', retryLimit: 1, retryDelay: 300, deleteAfterSeconds: 7 * 86_400 });
  }
  await boss.work(CLEANUP_QUEUE, { batchSize: 1, localConcurrency: 1 }, async () => {
    const result = await cleanup(db);
    log(
      `[cleanup] removed ${result.listings} listing(s) not seen for ${KEEP_DAYS} days and ` +
        `${result.crawlRuns} crawl run(s) and ${result.alerts} read alert(s) older than ${KEEP_DAYS} days`,
    );
    return result;
  });
  await boss.schedule(CLEANUP_QUEUE, CLEANUP_CRON, null, { tz: 'Europe/Berlin' });
  await boss.send(CLEANUP_QUEUE, {});
}
