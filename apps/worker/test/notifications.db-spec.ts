import { createPrismaClient, type PrismaClient } from '@apartment-hunter/db';
import { matchListing, notifyMissing } from '../src/matching/matcher.js';
import { DbOwnerNotifier, notifyMatch } from '../src/notify/owner.js';

// F3.3 on this run's throwaway database (vitest.config.db.ts): bell entries written by the worker.

describe('bell notifications (database)', () => {
  let db: PrismaClient;
  let owner: string;
  let other: string;
  let searchA: string;
  let searchB: string;
  let n = 0;

  const listing = async (title: string) =>
    (
      await db.listing.create({
        data: { portal: 'immoscout24', externalId: `bell-${++n}`, url: `https://www.immobilienscout24.de/expose/${n}`, title },
      })
    ).id;
  const bell = (userId: string) =>
    db.notification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, select: { kind: true, title: true, body: true, matchId: true, readAt: true } });

  beforeAll(async () => {
    db = createPrismaClient();
    // The test files share one database: keep other files' searches from matching these listings.
    await db.search.updateMany({ data: { active: false } });
    owner = (await db.user.create({ data: { email: 'bell@example.com', passwordHash: '!test-only' } })).id;
    other = (await db.user.create({ data: { email: 'bell-other@example.com', passwordHash: '!test-only' } })).id;
    // Two searches of the owner watch the same portal; the other user's search is paused and elsewhere.
    searchA = (await db.search.create({ data: { userId: owner, name: 'A', portals: ['immoscout24'] } })).id;
    searchB = (await db.search.create({ data: { userId: owner, name: 'B', portals: ['immoscout24'] } })).id;
    await db.search.create({ data: { userId: other, name: 'Other', portals: ['kleinanzeigen'], active: false } });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it('a notified flat becomes one unread bell entry, even when it matches two of the user’s searches', async () => {
    const id = await listing('Helle 2-Zimmer-Wohnung');
    const outcome = await matchListing(db, id); // no scorer: AI off, passed → notify
    expect(outcome.notify.toSorted()).toEqual([searchA, searchB].toSorted());

    const entries = await bell(owner);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'match', title: 'Helle 2-Zimmer-Wohnung', readAt: null });
    expect(entries[0]!.body).toContain('AI scoring is off');
    expect(await bell(other)).toEqual([]);

    // A retried job adds nothing.
    await matchListing(db, id);
    const match = await db.listingMatch.findFirstOrThrow({ where: { listingId: id } });
    expect(await notifyMatch(db, match.id)).toBe(false);
    expect(await bell(owner)).toHaveLength(1);
  });

  it('a skipped flat gets no bell entry', async () => {
    const id = await listing('Wohnungstausch: biete 2 Zimmer, suche 3');
    await db.listing.update({ where: { id }, data: { exclusion: 'swap' } });
    const before = (await bell(owner)).length;
    expect((await matchListing(db, id)).notify).toEqual([]);
    expect(await bell(owner)).toHaveLength(before);
  });

  it('a notify match left without a bell entry (worker stopped) gets one at the next start', async () => {
    const id = await listing('Altbau mit Balkon');
    await db.listingMatch.create({ data: { searchId: searchA, listingId: id, decision: 'notify', reasons: { reason: 'fits' } } });
    const old = await listing('Alte Anzeige');
    await db.listingMatch.create({
      data: { searchId: searchA, listingId: old, decision: 'notify', createdAt: new Date(Date.now() - 25 * 3_600_000) },
    });

    // Other test files' notify matches share this database, so count only this file's.
    await notifyMissing(db);
    expect(await notifyMissing(db)).toBe(0);
    const titles = (await bell(owner)).map((e) => e.title);
    expect(titles.at(-1)).toBe('Altbau mit Balkon');
    expect(titles).not.toContain('Alte Anzeige'); // the day-old one is left alone
    expect((await bell(owner)).at(-1)).toMatchObject({ body: 'fits' });
  });

  it('portal alerts go to every user of that portal', async () => {
    await db.portalAccount.create({ data: { userId: other, portal: 'immoscout24' } });
    const lines: string[] = [];
    await new DbOwnerNotifier(db, (l) => lines.push(l)).alert({
      kind: 'portal_blocked',
      portal: 'immoscout24',
      title: 'immoscout24 blocked us',
      body: 'Paused until 12:30.',
    });
    for (const user of [owner, other]) {
      expect((await bell(user)).at(-1)).toEqual({
        kind: 'portal_blocked',
        title: 'immoscout24 blocked us',
        body: 'Paused until 12:30.',
        matchId: null,
        readAt: null,
      });
    }
    expect(lines[0]).toContain('in the bell of 2 user(s)');
  });
});
