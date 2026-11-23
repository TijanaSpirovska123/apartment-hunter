import { createPrismaClient, type PrismaClient } from '@apartment-hunter/db';
import { cleanup, KEEP_DAYS } from '../src/cleanup/cleanup.js';

// F2.6 on this run's throwaway database (vitest.config.db.ts).

const NOW = new Date('2026-11-18T03:30:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

describe('cleanup (database)', () => {
  let db: PrismaClient;
  let userId: string;
  let searchId: string;

  const listing = (name: string, lastSeenAt: Date) =>
    db.listing.create({
      data: {
        portal: 'wggesucht',
        externalId: `cleanup-${name}`,
        url: `https://www.wg-gesucht.de/${name}.html`,
        title: name,
        firstSeenAt: daysAgo(10),
        lastSeenAt,
      },
    });
  const exists = async (name: string) =>
    (await db.listing.count({ where: { externalId: `cleanup-${name}` } })) === 1;

  beforeAll(async () => {
    db = createPrismaClient();
    userId = (await db.user.create({ data: { email: 'cleanup@example.com', passwordHash: '!test-only' } })).id;
    searchId = (await db.search.create({ data: { userId, name: 'Freiburg' } })).id;
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it(`deletes crawl runs older than ${KEEP_DAYS} days and keeps newer ones`, async () => {
    await db.crawlRun.createMany({
      data: [
        { portal: 'wggesucht', searchId, status: 'ok', startedAt: daysAgo(6) },
        { portal: 'wggesucht', searchId, status: 'blocked', startedAt: daysAgo(5.1) },
        { portal: 'wggesucht', searchId, status: 'ok', startedAt: daysAgo(4.9) },
      ],
    });
    const result = await cleanup(db, NOW);
    expect(result.crawlRuns).toBe(2);
    expect(await db.crawlRun.count({ where: { searchId } })).toBe(1);
  });

  it('deletes listings unseen for 5 days with their skipped matches, keeps listings still being seen', async () => {
    const old = await listing('old-skipped', daysAgo(6));
    await listing('old-unmatched', daysAgo(5.5));
    await listing('seen-today', daysAgo(0.1));
    await listing('seen-4-days-ago', daysAgo(4));
    await db.listingMatch.create({ data: { searchId, listingId: old.id, score: 20, decision: 'skip' } });

    const result = await cleanup(db, NOW);
    expect(result.listings).toBe(2);
    expect(await exists('old-skipped')).toBe(false);
    expect(await exists('old-unmatched')).toBe(false);
    expect(await db.listingMatch.count({ where: { listingId: old.id } })).toBe(0); // cascade
    expect(await exists('seen-today')).toBe(true);
    expect(await exists('seen-4-days-ago')).toBe(true);
  });

  it('never deletes an old listing that was notified, auto-applied, has a notification or an application', async () => {
    const notified = await listing('old-notified', daysAgo(30));
    const autoApplied = await listing('old-auto-applied', daysAgo(30));
    const withNotification = await listing('old-with-notification', daysAgo(30));
    const applied = await listing('old-applied', daysAgo(30));

    await db.listingMatch.create({ data: { searchId, listingId: notified.id, score: 90, decision: 'notify' } });
    await db.listingMatch.create({ data: { searchId, listingId: autoApplied.id, score: 95, decision: 'auto_apply' } });
    // A match whose decision was later changed to skip, but the owner had already been notified about it.
    const match = await db.listingMatch.create({
      data: { searchId, listingId: withNotification.id, score: 80, decision: 'skip' },
    });
    await db.notification.create({ data: { userId, matchId: match.id, title: 'old-with-notification', createdAt: daysAgo(29) } });
    await db.application.create({ data: { userId, listingId: applied.id, mode: 'manual', status: 'sent' } });

    expect((await cleanup(db, NOW)).listings).toBe(0);
    for (const name of ['old-notified', 'old-auto-applied', 'old-with-notification', 'old-applied']) {
      expect(await exists(name)).toBe(true);
    }
  });

  it(`deletes read app alerts older than ${KEEP_DAYS} days; unread and newer ones stay (F3.3)`, async () => {
    const alert = (title: string, createdAt: Date, readAt: Date | null) =>
      db.notification.create({ data: { userId, kind: 'portal_blocked', title, createdAt, readAt } });
    await alert('old-read', daysAgo(6), daysAgo(6));
    await alert('old-unread', daysAgo(6), null);
    await alert('new-read', daysAgo(1), daysAgo(1));

    expect((await cleanup(db, NOW)).alerts).toBe(1);
    const left = await db.notification.findMany({ where: { userId, kind: 'portal_blocked' }, select: { title: true } });
    expect(left.map((n) => n.title).toSorted()).toEqual(['new-read', 'old-unread']);
  });

  it('a second run right after deletes nothing', async () => {
    expect(await cleanup(db, NOW)).toEqual({ crawlRuns: 0, listings: 0, alerts: 0 });
  });
});
