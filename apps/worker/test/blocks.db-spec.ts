import { createPrismaClient, type PrismaClient } from '@apartment-hunter/db';
import { markAlerted, PAUSE_MINUTES, pausedPortals, recordBlock, recordSuccess } from '../src/blocks/blocks.js';

// F2.4 on this run's throwaway database (vitest.config.db.ts).

const NOW = new Date('2026-11-17T12:00:00Z');
const minutesLater = (m: number) => new Date(NOW.getTime() + m * 60_000);

describe('blocks (database)', () => {
  let db: PrismaClient;
  let userId: string;

  const status = async (portal: string) =>
    (await db.portalAccount.findUniqueOrThrow({ where: { userId_portal: { userId, portal } } })).status;

  beforeAll(async () => {
    db = createPrismaClient();
    userId = (await db.user.create({ data: { email: 'blocks@example.com', passwordHash: '!test-only' } })).id;
    await db.portalAccount.createMany({
      data: [
        { userId, portal: 'wggesucht', status: 'ok', sessionStateEnc: new Uint8Array([1, 2, 3]) },
        { userId, portal: 'kleinanzeigen', status: 'needs_login' },
        { userId, portal: 'immoscout24', status: 'ok', sessionStateEnc: new Uint8Array([4]) },
      ],
    });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it('a block pauses the portal for 30 min, marks its accounts blocked, and asks for one alert', async () => {
    const first = await recordBlock(db, 'wggesucht', 'HTTP 403', NOW);
    expect(first).toEqual({ pausedUntil: minutesLater(PAUSE_MINUTES), alert: true });
    expect(await status('wggesucht')).toBe('blocked');
    expect(await status('immoscout24')).toBe('ok'); // other portals untouched

    const paused = await pausedPortals(db, minutesLater(10));
    expect(paused.get('wggesucht')).toEqual(minutesLater(30));
    expect(paused.has('immoscout24')).toBe(false);
    expect((await pausedPortals(db, minutesLater(31))).size).toBe(0); // pause over
  });

  it('blocked again in the same episode: pause extended, no second alert', async () => {
    await markAlerted(db, 'wggesucht', NOW);
    const again = await recordBlock(db, 'wggesucht', 'captcha page', minutesLater(31));
    expect(again).toEqual({ pausedUntil: minutesLater(61), alert: false });
    const row = await db.portalPause.findUniqueOrThrow({ where: { portal: 'wggesucht' } });
    expect(row).toMatchObject({ reason: 'captcha page', blockedAt: NOW, alertedAt: NOW });
  });

  it('an alert that was never sent is asked for again on the next block', async () => {
    expect((await recordBlock(db, 'kleinanzeigen', 'captcha page', NOW)).alert).toBe(true);
    expect((await recordBlock(db, 'kleinanzeigen', 'captcha page', minutesLater(31))).alert).toBe(true);
  });

  it('a successful crawl ends the episode and restores account statuses; a later block alerts again', async () => {
    expect(await recordSuccess(db, 'wggesucht')).toEqual({ alerted: true }); // alerted → a "works again" alert too
    expect(await recordSuccess(db, 'kleinanzeigen')).toEqual({ alerted: false });
    expect(await status('wggesucht')).toBe('ok'); // login session saved
    expect(await status('kleinanzeigen')).toBe('needs_login'); // none saved
    expect(await db.portalPause.count()).toBe(0);
    expect(await recordSuccess(db, 'wggesucht')).toBeNull(); // nothing to lift

    expect((await recordBlock(db, 'wggesucht', 'HTTP 429', minutesLater(120))).alert).toBe(true);
  });
});
