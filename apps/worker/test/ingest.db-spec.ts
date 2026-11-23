import { createPrismaClient, type PrismaClient } from '@apartment-hunter/db';
import type { NormalizedListing } from '@apartment-hunter/shared';
import { PgBoss } from 'pg-boss';
import { ensureMatchQueue, ingestListings, MATCH_QUEUE, type MatchJobData } from '../src/ingest/ingest.js';

// Real Postgres + pg-boss on this run's throwaway database (vitest.config.db.ts).

const listing = (n: number, over: Partial<NormalizedListing> = {}): NormalizedListing => ({
  portal: 'wggesucht',
  externalId: `ext-${n}`,
  url: `https://www.wg-gesucht.de/wohnungen-in-Freiburg.${n}.html`,
  title: `3-Zimmer-Wohnung ${n}`,
  address: `Hauptstraße ${n}, 79098 Freiburg`,
  zip: '79098',
  city: 'Freiburg im Breisgau',
  rooms: 3,
  m2: 68.5,
  coldRentEur: 950,
  warmRentEur: 1150,
  depositEur: 2850,
  availableFrom: '2027-01-01',
  landlordType: 'private',
  description: 'Helle Wohnung mit Balkon',
  imageUrls: [`https://img.example/${n}.jpg`],
  raw: { id: n },
  ...over,
});

describe('ingest (database)', () => {
  let db: PrismaClient;
  let boss: PgBoss;
  let searchId: string;
  let crawlRunId: string;

  // Only this file's jobs: the test files share one database and pg-boss schema.
  const matchJobs = async () =>
    db.$queryRaw<{ data: MatchJobData }[]>`SELECT data FROM pgboss.job WHERE name = ${MATCH_QUEUE} AND data->>'crawlRunId' = ${crawlRunId} ORDER BY created_on`;

  beforeAll(async () => {
    db = createPrismaClient();
    boss = new PgBoss({ connectionString: process.env.DATABASE_URL, schema: 'pgboss' });
    await boss.start();
    await ensureMatchQueue(boss);
    const user = await db.user.create({ data: { email: 'ingest@example.com', passwordHash: '!test-only' } });
    searchId = (await db.search.create({ data: { userId: user.id, name: 'Freiburg' } })).id;
    crawlRunId = (await db.crawlRun.create({ data: { portal: 'wggesucht', searchId } })).id;
  });

  afterAll(async () => {
    await boss.stop({ graceful: false });
    await db.$disconnect();
  });

  it('stores new listings and queues one match job per new row', async () => {
    const result = await ingestListings(db, boss, [listing(1), listing(2), listing(3)], { searchId, crawlRunId });
    expect(result.found).toBe(3);
    expect(result.newIds).toHaveLength(3);

    const jobs = await matchJobs();
    expect(jobs.map((j) => j.data.listingId).sort()).toEqual([...result.newIds].sort());
    expect(jobs[0]?.data).toMatchObject({ searchId, crawlRunId });

    const stored = await db.listing.findFirstOrThrow({ where: { portal: 'wggesucht', externalId: 'ext-1' } });
    expect(stored).toMatchObject({
      title: '3-Zimmer-Wohnung 1',
      zip: '79098',
      landlordType: 'private',
      imageUrls: ['https://img.example/1.jpg'],
      raw: { id: 1 },
      fingerprint: 'hauptstr1|79098|69|1150',
    });
    expect(stored.m2?.toNumber()).toBe(68.5);
    expect(stored.warmRentEur?.toNumber()).toBe(1150);
    expect(stored.availableFrom?.toISOString().slice(0, 10)).toBe('2027-01-01');
  });

  it('same crawl twice → zero new the second time, only last_seen_at moves', async () => {
    const before = await db.listing.findFirstOrThrow({ where: { externalId: 'ext-1' } });
    const jobsBefore = (await matchJobs()).length;

    const again = await ingestListings(db, boss, [listing(1), listing(2), listing(3)], { searchId, crawlRunId });
    expect(again).toEqual({ found: 3, newIds: [] });
    expect((await matchJobs()).length).toBe(jobsBefore);

    const after = await db.listing.findFirstOrThrow({ where: { externalId: 'ext-1' } });
    expect(after.id).toBe(before.id);
    expect(after.firstSeenAt).toEqual(before.firstSeenAt);
    expect(after.lastSeenAt.getTime()).toBeGreaterThan(before.lastSeenAt.getTime());
  });

  it('only the unseen listing of a mixed crawl is new; duplicates inside one crawl count once', async () => {
    const result = await ingestListings(db, boss, [listing(2), listing(4), listing(4), listing(3)], { searchId, crawlRunId });
    expect(result.found).toBe(3);
    expect(result.newIds).toHaveLength(1);
    expect(await db.listing.count({ where: { externalId: { startsWith: 'ext-' } } })).toBe(4); // other files share the DB
  });

  it('the same external id on another portal is a different listing', async () => {
    const result = await ingestListings(db, boss, [listing(1, { portal: 'kleinanzeigen' })], { searchId, crawlRunId });
    expect(result.newIds).toHaveLength(1);
  });

  it('stores listings with missing facts (no fingerprint)', async () => {
    const bare: NormalizedListing = { portal: 'immoscout24', externalId: 'bare', url: 'https://www.immobilienscout24.de/expose/1', title: 'Wohnung' };
    expect((await ingestListings(db, boss, [bare], { searchId, crawlRunId })).newIds).toHaveLength(1);
    const stored = await db.listing.findFirstOrThrow({ where: { externalId: 'bare' } });
    expect(stored).toMatchObject({ fingerprint: null, m2: null, imageUrls: [], raw: null });
  });

  it('rolls the listings back when the match job cannot be queued, so they stay "new"', async () => {
    const failing = { send: async () => Promise.reject(new Error('queue down')) } as unknown as PgBoss;
    await expect(ingestListings(db, failing, [listing(99)], { searchId, crawlRunId })).rejects.toThrow('queue down');
    expect(await db.listing.count({ where: { externalId: 'ext-99' } })).toBe(0);

    const retry = await ingestListings(db, boss, [listing(99)], { searchId, crawlRunId });
    expect(retry.newIds).toHaveLength(1);
  });
});
