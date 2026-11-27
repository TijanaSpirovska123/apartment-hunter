import type { PrismaClient } from '@apartment-hunter/db';
import { CRAWL_PORTALS } from '@apartment-hunter/shared';
import type { PgBoss } from 'pg-boss';
import { createConnector } from '../connectors/index.js';
import { markAlerted, pausedPortals, recordBlock, recordSuccess } from '../blocks/blocks.js';
import { isBaselineCrawl } from '../ingest/baseline.js';
import { ensureMatchQueue, ingestListings } from '../ingest/ingest.js';
import { DbOwnerNotifier, type OwnerNotifier } from '../notify/owner.js';
import { runCrawl, type CrawlDeps } from './crawl.js';
import { createPortalPacer } from './timing.js';
import { lookUpKleinanzeigen } from '../connectors/kleinanzeigen.js';
import { crawlPlan, crawlQueue, type CrawlJobData, type PortalUrlRow, type SearchForCrawl } from './targets.js';
import { lastRunKey, scheduleDue, type TickDeps } from './tick.js';

export const TICK_QUEUE = 'crawl-tick';

const searchColumns = {
  id: true,
  userId: true,
  name: true,
  active: true,
  portals: true,
  checkInterval: true,
  city: true,
  centerLat: true,
  centerLng: true,
  radiusKm: true,
} as const;

/** F1.7: a town Kleinanzeigen did not know is asked about again after this long. */
const UNKNOWN_TOWN_RETRY_MS = 24 * 3_600_000;

/**
 * F2.1: pg-boss runs `crawl-tick` every minute, which queues each due portal search URL on its portal's own
 * queue (`crawl-immoscout24`, …). F1.6: the URLs come from the Portals page (`portal_urls`); a URL is crawled
 * once, at the fastest interval among the active searches that tick its portal. Each portal queue has one worker with concurrency 1, so a portal never
 * sees more than one request from us at a time. Queues are `stately`: one waiting crawl per URL at most.
 */
export async function startScheduler(
  boss: PgBoss,
  db: PrismaClient,
  log: (m: string) => void = console.log,
  notifier: OwnerNotifier = new DbOwnerNotifier(db),
) {
  const activeSearches = () =>
    db.search.findMany({ where: { active: true }, select: searchColumns }) as Promise<SearchForCrawl[]>;
  const portalUrls = (): Promise<PortalUrlRow[]> =>
    db.portalUrl.findMany({ select: { userId: true, portal: true, url: true }, orderBy: { createdAt: 'asc' } });

  const locationIds = async () => {
    const rows = await db.portalLocation.findMany({ where: { portal: 'kleinanzeigen' } });
    return new Map(
      rows
        .filter((r) => r.locationId !== null || Date.now() - r.lookedUpAt.getTime() < UNKNOWN_TOWN_RETRY_MS)
        .map((r) => [r.query, r.locationId]),
    );
  };

  const tickDeps: TickDeps = {
    activeSearches,
    portalUrls,
    locationIds,
    async lastStarts() {
      // Older runs do not matter: a URL not crawled for a day is overdue either way.
      const rows = await db.crawlRun.groupBy({
        by: ['portal', 'searchUrl'],
        where: { searchUrl: { not: null }, startedAt: { gte: new Date(Date.now() - 2 * 86_400_000) } },
        _max: { startedAt: true },
      });
      return new Map(
        rows
          .filter((r) => r.searchUrl && r._max.startedAt)
          .map((r) => [lastRunKey(r.portal, r.searchUrl!), r._max.startedAt!]),
      );
    },
    pausedPortals: () => pausedPortals(db),
    send: (queue, data, options) => boss.send(queue, data, options),
    now: () => new Date(),
    random: Math.random,
    log,
  };

  const pace = createPortalPacer();
  const crawlDeps: CrawlDeps = {
    pace,
    currentPlan: async () => crawlPlan(await activeSearches(), await portalUrls(), await locationIds()),
    async locate(portal, town) {
      if (portal !== 'kleinanzeigen') throw new Error(`${portal} has no town lookup`);
      const found = await lookUpKleinanzeigen(town);
      await db.portalLocation.upsert({
        where: { portal_query: { portal, query: town } },
        create: { portal, query: town, locationId: found?.id ?? null, label: found?.label ?? null },
        update: { locationId: found?.id ?? null, label: found?.label ?? null, lookedUpAt: new Date() },
      });
      return found?.id ?? null;
    },
    isBaseline: (target) => isBaselineCrawl(db, target),
    pausedUntil: async (portal) => (await pausedPortals(db)).get(portal) ?? null,
    async lastStartedAt({ portal, url }) {
      const last = await db.crawlRun.findFirst({
        where: { portal, searchUrl: url },
        orderBy: { startedAt: 'desc' },
        select: { startedAt: true },
      });
      return last?.startedAt ?? null;
    },
    now: () => new Date(),
    async onBlocked(portal, reason) {
      const { pausedUntil, alert } = await recordBlock(db, portal, reason);
      const until = pausedUntil.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
      log(`[blocks] ${portal} paused until ${until} after a block page: ${reason}`);
      if (!alert) return;
      await notifier.alert({
        kind: 'portal_blocked',
        portal,
        title: `${portal} blocked us`,
        body:
          `${portal} showed a captcha or block page (${reason}). Crawling it is paused until ${until}; ` +
          'saved accounts are marked blocked. Nothing is retried before then. If it keeps happening, check the ' +
          'portal by hand in a browser.',
      });
      await markAlerted(db, portal);
    },
    async onSuccess(portal) {
      const lifted = await recordSuccess(db, portal);
      if (!lifted) return;
      log(`[blocks] ${portal} works again; pause lifted`);
      if (lifted.alerted) {
        await notifier.alert({
          kind: 'portal_ok',
          portal,
          title: `${portal} works again`,
          body: `Crawling ${portal} succeeded again; the pause is lifted and new flats are checked as usual.`,
        });
      }
    },
    async startRun(run) {
      const row = await db.crawlRun.create({ data: { ...run, status: 'running' }, select: { id: true } });
      return row.id;
    },
    async finishRun(id, result) {
      await db.crawlRun.update({ where: { id }, data: { ...result, finishedAt: new Date() } });
    },
    search: (portal, url) => createConnector(portal).search({ searchUrl: url }),
    async ingest(listings, context) {
      const result = await ingestListings(db, boss, listings, context);
      return { found: result.found, new: result.newIds.length };
    },
    log,
  };

  // Runs still "running" from a worker that was stopped mid-crawl will never finish; close them.
  const stale = await db.crawlRun.updateMany({
    where: { status: 'running', startedAt: { lt: new Date(Date.now() - 5 * 60_000) } },
    data: { status: 'error', error: 'worker stopped during the crawl', finishedAt: new Date() },
  });
  if (stale.count > 0) log(`[scheduler] closed ${stale.count} crawl run(s) left over from a stopped worker`);

  // No retries: a failed crawl is simply crawled again at the next interval. A job may first wait up to 150 s for
  // the portal's calm pace (PORTAL_GAP), so it gets 10 minutes before pg-boss counts it as stuck.
  const crawlQueueOptions = { policy: 'stately', retryLimit: 0, expireInSeconds: 600, deleteAfterSeconds: 2 * 86_400 } as const;
  for (const portal of CRAWL_PORTALS) {
    await ensureQueue(boss, crawlQueue(portal), crawlQueueOptions);
    // Queues made by an older worker keep their old options otherwise.
    await boss.updateQueue(crawlQueue(portal), { expireInSeconds: crawlQueueOptions.expireInSeconds });
  }
  await ensureMatchQueue(boss);
  await ensureQueue(boss, TICK_QUEUE, { policy: 'stately', retryLimit: 0, expireInSeconds: 60, deleteAfterSeconds: 3600 });

  await boss.work<object>(TICK_QUEUE, { batchSize: 1, localConcurrency: 1 }, async () => {
    await scheduleDue(tickDeps);
  });
  for (const portal of CRAWL_PORTALS) {
    await boss.work<CrawlJobData>(
      crawlQueue(portal),
      { batchSize: 1, localConcurrency: 1, pollingIntervalSeconds: 5 },
      async ([job]) => (job ? runCrawl(job.data, crawlDeps) : undefined),
    );
  }
  await boss.schedule(TICK_QUEUE, '* * * * *');

  const first = await scheduleDue(tickDeps); // don't wait up to a minute for the first cron tick
  log(`[scheduler] started: ${first.targets} search URL(s) to crawl on ${CRAWL_PORTALS.join(', ')}`);
}

async function ensureQueue(boss: PgBoss, name: string, options: Parameters<PgBoss['createQueue']>[1]) {
  if (!(await boss.getQueue(name))) await boss.createQueue(name, options);
}
