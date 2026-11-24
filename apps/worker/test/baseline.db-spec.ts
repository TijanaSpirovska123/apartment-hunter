import { createPrismaClient, type PrismaClient } from '@apartment-hunter/db';
import type { NormalizedListing } from '@apartment-hunter/shared';
import { PgBoss } from 'pg-boss';
import { isBaselineCrawl } from '../src/ingest/baseline.js';
import { ensureMatchQueue, ingestListings, MATCH_QUEUE } from '../src/ingest/ingest.js';

// F2.3 on this run's throwaway database (vitest.config.db.ts).

const URL_A = 'https://www.wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html';
const URL_B = 'https://www.wg-gesucht.de/wohnungen-in-Emmendingen.398.2.1.0.html';
const NOW = new Date('2026-11-17T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

const listing = (n: number): NormalizedListing => ({
  portal: 'wggesucht',
  externalId: `baseline-${n}`,
  url: `https://www.wg-gesucht.de/${n}.html`,
  title: `Wohnung ${n}`,
});

describe('baseline (database)', () => {
  let db: PrismaClient;
  let boss: PgBoss;
  let searchId: string;

  const matchJobCount = async () =>
    Number((await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pgboss.job WHERE name = ${MATCH_QUEUE}`)[0]?.n);
  const run = (status: string, startedAt: Date, url = URL_A) =>
    db.crawlRun.create({ data: { portal: 'wggesucht', searchId, searchUrl: url, status, startedAt } });

  beforeAll(async () => {
    db = createPrismaClient();
    boss = new PgBoss({ connectionString: process.env.DATABASE_URL, schema: 'pgboss' });
    await boss.start();
    await ensureMatchQueue(boss);
    const user = await db.user.create({ data: { email: 'baseline@example.com', passwordHash: '!test-only' } });
    searchId = (await db.search.create({ data: { userId: user.id, name: 'Freiburg' } })).id;
  });

  afterAll(async () => {
    await boss.stop({ graceful: false });
    await db.$disconnect();
  });

  it('a baseline ingest stores the listings but queues no match job', async () => {
    const before = await matchJobCount();
    const crawlRunId = (await run('running', NOW)).id;
    const result = await ingestListings(db, boss, [listing(1), listing(2)], { crawlRunId, baseline: true });
    expect(result.newIds).toHaveLength(2);
    expect(await db.listing.count({ where: { externalId: { startsWith: 'baseline-' } } })).toBe(2);
    expect(await matchJobCount()).toBe(before);

    // The listing that appears after the baseline is new and does get its match job.
    const next = await ingestListings(db, boss, [listing(1), listing(2), listing(3)], { crawlRunId });
    expect(next.newIds).toHaveLength(1);
    expect(await matchJobCount()).toBe(before + 1);
  });

  it('first crawl of a URL is a baseline; after a successful crawl it is not', async () => {
    await db.crawlRun.deleteMany({ where: { searchId } });
    const target = { portal: 'wggesucht', url: URL_A };
    expect(await isBaselineCrawl(db, target, NOW)).toBe(true);
    await run('ok', hoursAgo(1));
    expect(await isBaselineCrawl(db, target, NOW)).toBe(false);
  });

  it('blocked, failed or unfinished crawls do not end the baseline', async () => {
    await db.crawlRun.deleteMany({ where: { searchId } });
    await run('blocked', hoursAgo(1));
    await run('error', hoursAgo(0.5));
    await run('running', hoursAgo(0.1));
    expect(await isBaselineCrawl(db, { portal: 'wggesucht', url: URL_A }, NOW)).toBe(true);
    await run('empty', hoursAgo(0.05)); // an empty result page is a successful crawl
    expect(await isBaselineCrawl(db, { portal: 'wggesucht', url: URL_A }, NOW)).toBe(false);
  });

  it('is per URL: a town URL added later starts with its own baseline', async () => {
    await db.crawlRun.deleteMany({ where: { searchId } });
    await run('ok', hoursAgo(1), URL_A);
    expect(await isBaselineCrawl(db, { portal: 'wggesucht', url: URL_B }, NOW)).toBe(true);
  });

  it('F1.6: runs of portal URLs (no search) and older runs of a search both count', async () => {
    await db.crawlRun.deleteMany({ where: { searchUrl: URL_A } });
    await db.crawlRun.create({ data: { portal: 'wggesucht', searchUrl: URL_A, status: 'ok', startedAt: hoursAgo(1) } });
    expect(await isBaselineCrawl(db, { portal: 'wggesucht', url: URL_A }, NOW)).toBe(false);
    await db.crawlRun.deleteMany({ where: { searchUrl: URL_A } });
    await run('ok', hoursAgo(1)); // made by a search before F1.6
    expect(await isBaselineCrawl(db, { portal: 'wggesucht', url: URL_A }, NOW)).toBe(false);
  });

  it('after more than 24 h without a successful crawl (long pause) it starts over', async () => {
    await db.crawlRun.deleteMany({ where: { searchId } });
    await run('ok', hoursAgo(30));
    expect(await isBaselineCrawl(db, { portal: 'wggesucht', url: URL_A }, NOW)).toBe(true);
    await run('ok', hoursAgo(10)); // laptop off overnight: still within 24 h
    expect(await isBaselineCrawl(db, { portal: 'wggesucht', url: URL_A }, NOW)).toBe(false);
  });
});
