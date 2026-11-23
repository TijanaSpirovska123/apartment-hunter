import { createPrismaClient, type PrismaClient } from '@apartment-hunter/db';
import type { NormalizedListing } from '@apartment-hunter/shared';
import { PgBoss } from 'pg-boss';
import { ensureMatchQueue, ingestListings } from '../src/ingest/ingest.js';
import { matchListing } from '../src/matching/matcher.js';

// F3.1 on this run's throwaway database (vitest.config.db.ts).

describe('matcher (database)', () => {
  let db: PrismaClient;
  let boss: PgBoss;
  let userId: string;
  let freiburg: string;
  let emmendingen: string;
  let crawlRunId: string;

  const store = async (l: Partial<NormalizedListing> & { externalId: string }) => {
    const listing: NormalizedListing = {
      portal: 'kleinanzeigen',
      url: `https://www.kleinanzeigen.de/s-anzeige/${l.externalId}`,
      title: '2-Zimmer-Wohnung',
      zip: '79102',
      city: 'Freiburg im Breisgau',
      rooms: 2,
      m2: 55,
      coldRentEur: 900,
      ...l,
    };
    const { newIds } = await ingestListings(db, boss, [listing], { searchId: freiburg, crawlRunId });
    return newIds[0]!;
  };
  const matches = (listingId: string) =>
    db.listingMatch.findMany({ where: { listingId }, orderBy: { searchId: 'asc' }, select: { searchId: true, decision: true, score: true, reasons: true } });

  beforeAll(async () => {
    db = createPrismaClient();
    // The test files share one database: other files' searches must not match these listings.
    await db.search.updateMany({ data: { active: false } });
    boss = new PgBoss({ connectionString: process.env.DATABASE_URL, schema: 'pgboss' });
    await boss.start();
    await ensureMatchQueue(boss);
    userId = (await db.user.create({ data: { email: 'matcher@example.com', passwordHash: '!test-only' } })).id;
    const base = { userId, portals: ['kleinanzeigen', 'wggesucht'], maxRentEur: 1000 };
    freiburg = (await db.search.create({ data: { ...base, name: 'Freiburg', areaZips: ['79102'], areaPlaces: ['Freiburg'] } })).id;
    emmendingen = (
      await db.search.create({ data: { ...base, name: 'Emmendingen', areaZips: ['79312'], areaPlaces: ['Emmendingen'] } })
    ).id;
    // Neither of these may get a match row: one is paused, the other does not watch Kleinanzeigen.
    await db.search.create({ data: { ...base, name: 'Paused', active: false, areaZips: ['79102'] } });
    await db.search.create({ data: { ...base, name: 'WG only', portals: ['wggesucht'], areaZips: ['79102'] } });
    crawlRunId = (await db.crawlRun.create({ data: { portal: 'kleinanzeigen', searchId: freiburg, status: 'ok' } })).id;
  });

  afterAll(async () => {
    await boss.stop({ graceful: false });
    await db.$disconnect();
  });

  it('checks a new listing against every active search on its portal, not only the one that found it', async () => {
    const id = await store({ externalId: 'm-1' });
    const outcome = await matchListing(db, id);
    expect(outcome).toEqual({ passed: [freiburg], skipped: [emmendingen], notify: [freiburg] }); // no AI scorer: notified

    const rows = await matches(id);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.searchId === freiburg)).toMatchObject({ decision: 'notify', score: null, reasons: { hardFilter: [] } });
    expect(rows.find((r) => r.searchId === emmendingen)).toMatchObject({
      decision: 'skip',
      reasons: { hardFilter: ['postcode 79102 outside the area'] },
    });
  });

  it('flags swap offers at ingest and skips them for every search', async () => {
    const id = await store({ externalId: 'm-2', title: 'TAUSCHWOHNUNG Schöne 2-Zimmer-Wohnung in der Wiehre' });
    expect((await db.listing.findUniqueOrThrow({ where: { id } })).exclusion).toBe('swap');
    const outcome = await matchListing(db, id);
    expect(outcome.passed).toEqual([]);
    expect(outcome.skipped.toSorted()).toEqual([freiburg, emmendingen].toSorted());
    expect((await matches(id)).every((r) => r.decision === 'skip')).toBe(true);
  });

  it('a retried job changes nothing', async () => {
    const id = await store({ externalId: 'm-3', coldRentEur: 1200 });
    await matchListing(db, id);
    const before = await matches(id);
    await matchListing(db, id);
    expect(await matches(id)).toEqual(before);
    expect(before.find((r) => r.searchId === freiburg)?.reasons).toEqual({ hardFilter: ['rent 1.200 € above 1.000 €'] });
  });

  it('a listing removed by the cleanup meanwhile is ignored', async () => {
    expect(await matchListing(db, '00000000-0000-4000-8000-000000000000')).toEqual({ passed: [], skipped: [], notify: [] });
  });
});
