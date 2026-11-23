import { createPrismaClient, type PrismaClient } from '@apartment-hunter/db';
import { matchListing, scorePending, UNSCORED_REASON } from '../src/matching/matcher.js';
import type { Scorer } from '../src/matching/score.js';

// F3.2 on this run's throwaway database (vitest.config.db.ts), with a fake scorer instead of Claude.

describe('scoring matches (database)', () => {
  let db: PrismaClient;
  let searchId: string;
  let n = 0;

  const listing = async (title: string) =>
    (
      await db.listing.create({
        data: { portal: 'wggesucht', externalId: `score-${++n}`, url: `https://www.wg-gesucht.de/${n}.html`, title },
      })
    ).id;
  const match = (listingId: string) => db.listingMatch.findUniqueOrThrow({ where: { searchId_listingId: { searchId, listingId } } });
  const fixed = (score: number): Scorer => async () => ({
    score,
    must_haves_met: ['balcony'],
    deal_breakers_hit: [],
    one_line_reason: `fits, ${score}`,
  });

  beforeAll(async () => {
    db = createPrismaClient();
    // The test files share one database: other files' searches would also match these listings, and
    // scorePending only looks at active searches.
    await db.search.updateMany({ data: { active: false } });
    const userId = (await db.user.create({ data: { email: 'score@example.com', passwordHash: '!test-only' } })).id;
    searchId = (
      await db.search.create({
        data: { userId, name: 'Wiehre', portals: ['wggesucht'], minScore: 70, description: 'Balkon, ruhig' },
      })
    ).id;
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it('a score at or above min_score notifies, below it skips; the reason is stored', async () => {
    const good = await listing('Helle 3-Zimmer-Wohnung mit Balkon');
    expect((await matchListing(db, good, undefined, fixed(70))).notify).toEqual([searchId]);
    expect(await match(good)).toMatchObject({
      score: 70,
      decision: 'notify',
      reasons: { hardFilter: [], mustHavesMet: ['balcony'], dealBreakersHit: [], reason: 'fits, 70', fallback: false, scored: true },
    });

    const meh = await listing('Wohnung an der B31');
    expect((await matchListing(db, meh, undefined, fixed(69))).notify).toEqual([]);
    expect(await match(meh)).toMatchObject({ score: 69, decision: 'skip' });
  });

  it('one retry, then the fallback score 50 (below the default min score, so not notified)', async () => {
    let calls = 0;
    const flaky: Scorer = async (l, s) => {
      calls++;
      if (calls === 1) throw new Error('overloaded');
      return fixed(90)(l, s);
    };
    const retried = await listing('Altbau in der Wiehre');
    await matchListing(db, retried, undefined, flaky);
    expect(calls).toBe(2);
    expect(await match(retried)).toMatchObject({ score: 90, decision: 'notify' });

    const down: Scorer = async () => {
      throw new Error('connection refused');
    };
    const failed = await listing('Dachwohnung');
    await matchListing(db, failed, undefined, down);
    const row = await match(failed);
    expect(row).toMatchObject({ score: 50, decision: 'skip', reasons: { fallback: true } });
    expect((row.reasons as { reason: string }).reason).toContain('connection refused');
  });

  it('without a scorer (no API key) a match that passes the hard filter is notified unscored', async () => {
    const unscored = await listing('Maisonette mit Dachterrasse');
    expect(await matchListing(db, unscored)).toMatchObject({ passed: [searchId], notify: [searchId] });
    expect(await match(unscored)).toMatchObject({
      score: null,
      decision: 'notify',
      reasons: { hardFilter: [], reason: UNSCORED_REASON, scored: false },
    });
  });

  it('a match left undecided (worker stopped mid-job) is decided at the next start, but not twice', async () => {
    const waiting = await listing('Souterrain mit Garten');
    await db.listingMatch.create({ data: { searchId, listingId: waiting, reasons: { hardFilter: [] } } });

    let calls = 0;
    const counting: Scorer = async (l, s) => {
      calls++;
      return fixed(80)(l, s);
    };
    expect(await scorePending(db, counting)).toBe(1);
    expect(await match(waiting)).toMatchObject({ score: 80, decision: 'notify' });
    expect(await scorePending(db, counting)).toBe(0);
    await matchListing(db, waiting, undefined, counting); // a retried job
    expect(calls).toBe(1);
  });

  it('pending matches older than a day are left alone', async () => {
    const old = await listing('Alte Anzeige');
    await db.listingMatch.create({
      data: { searchId, listingId: old, reasons: { hardFilter: [] }, createdAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    expect(await scorePending(db, fixed(99))).toBe(0);
    expect(await scorePending(db, null)).toBe(0);
    expect(await match(old)).toMatchObject({ decision: null });
  });
});
