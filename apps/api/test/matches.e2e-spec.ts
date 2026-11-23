import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { hashSessionToken, newSessionToken, SESSION_COOKIE } from '../src/auth/session-token.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';

// F3.5 on the per-run test database (vitest.config.e2e.ts). The worker writes matches; here we read them.

describe('matches (e2e)', () => {
  let app: INestApplication;
  let db: PrismaService['db'];
  let cookie: string;
  let otherCookie: string;
  let freiburg: string;
  let umland: string;
  const ids: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const get = (path: string, c = cookie) => http().get(path).set('Cookie', c);

  async function signedInUser(email: string): Promise<{ id: string; cookie: string }> {
    const user = await db.user.create({ data: { email, passwordHash: '!test-only' } });
    const token = newSessionToken();
    await db.session.create({
      data: { id: hashSessionToken(token), userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) },
    });
    return { id: user.id, cookie: `${SESSION_COOKIE}=${token}` };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService).db;
    const me = await signedInUser('matches@example.com');
    cookie = me.cookie;
    const other = await signedInUser('matches-other@example.com');
    otherCookie = other.cookie;

    freiburg = (await db.search.create({ data: { userId: me.id, name: 'Freiburg', portals: ['kleinanzeigen'] } })).id;
    umland = (await db.search.create({ data: { userId: me.id, name: 'Umland', portals: ['kleinanzeigen'] } })).id;
    const otherSearch = (await db.search.create({ data: { userId: other.id, name: 'Other', portals: ['kleinanzeigen'] } })).id;

    let minute = 0;
    const flat = async (key: string, extra: object = {}) => {
      ids[key] = (
        await db.listing.create({
          data: {
            portal: 'kleinanzeigen',
            externalId: `matches-${key}`,
            url: `https://www.kleinanzeigen.de/s-anzeige/${key}`,
            title: key,
            firstSeenAt: new Date(Date.UTC(2026, 10, 23, 8, minute++)),
            ...extra,
          },
        })
      ).id;
      return ids[key]!;
    };
    const match = (searchId: string, listingId: string, decision: string | null, reasons: object, score: number | null = null) =>
      db.listingMatch.create({ data: { searchId, listingId, decision, reasons, score } });
    const note = (matchId: string, data: object = {}) =>
      db.notification.create({ data: { userId: me.id, matchId, title: 't', ...data } });

    // Oldest first: notified by both searches (scored), opened.
    const both = await flat('both', { warmRentEur: 950, m2: 55.5, rooms: 2, zip: '79102', city: 'Freiburg', imageUrls: ['https://img/1.jpg'] });
    const m1 = await match(freiburg, both, 'notify', { reason: 'Quiet, balcony.' }, 81);
    await match(umland, both, 'notify', { reason: 'Close to the S-Bahn.' }, 74);
    await note(m1.id, { action: 'open', readAt: new Date() });
    // Notified by Umland only, unread; Freiburg skipped it on the hard filter.
    const umlandOnly = await flat('umland-only');
    await match(freiburg, umlandOnly, 'skip', { hardFilter: ['rent 1.250 € above 1.100 €', 'Emmendingen outside the area'] });
    const m2 = await match(umland, umlandOnly, 'notify', { reason: 'Passed your search filters (AI scoring is off).' });
    await note(m2.id);
    // Skipped by the owner.
    const skipped = await flat('skipped');
    await note((await match(freiburg, skipped, 'notify', { reason: 'ok' })).id, { action: 'skip', readAt: new Date() });
    // Filtered out by every search.
    const filtered = await flat('filtered');
    await match(freiburg, filtered, 'skip', { hardFilter: ['swap offer'] });
    // Another user's flat.
    const others = await flat('others');
    await match(otherSearch, others, 'notify', { reason: 'theirs' });
  });

  afterAll(async () => {
    await app.close();
  });

  it('without a session → 401', async () => {
    await http().get('/api/matches').expect(401);
  });

  it('lists notified flats newest first, one row per flat, with status and every search that checked it', async () => {
    const { body } = await get('/api/matches').expect(200);
    expect(body.map((m: { title: string }) => m.title)).toEqual(['skipped', 'umland-only', 'both']);
    const [skipped, umlandOnly, both] = body;
    expect(skipped.status).toBe('skipped');
    expect(umlandOnly).toMatchObject({ status: 'new', score: null, notificationId: expect.any(String) });
    expect(umlandOnly.searches).toEqual([
      { searchId: umland, searchName: 'Umland', decision: 'notify', score: null, reason: 'Passed your search filters (AI scoring is off).' },
      { searchId: freiburg, searchName: 'Freiburg', decision: 'skip', score: null, reason: 'rent 1.250 € above 1.100 €; Emmendingen outside the area' },
    ]);
    expect(both).toMatchObject({
      listingId: ids.both,
      status: 'opened',
      score: 81,
      warmRentEur: 950,
      m2: 55.5,
      rooms: 2,
      zip: '79102',
      city: 'Freiburg',
      imageUrl: 'https://img/1.jpg',
      url: 'https://www.kleinanzeigen.de/s-anzeige/both',
      firstSeenAt: '2026-11-23T08:00:00.000Z',
    });
    expect(both.searches.map((s: { searchName: string }) => s.searchName)).toEqual(['Freiburg', 'Umland']);
  });

  it('filters by search; ?all=true adds flats no search notified', async () => {
    const byFreiburg = await get(`/api/matches?searchId=${freiburg}`).expect(200);
    expect(byFreiburg.body.map((m: { title: string }) => m.title)).toEqual(['skipped', 'both']);

    const all = await get(`/api/matches?searchId=${freiburg}&all=true`).expect(200);
    expect(all.body.map((m: { title: string }) => m.title)).toEqual(['filtered', 'skipped', 'umland-only', 'both']);
    expect(all.body[0]).toMatchObject({ status: 'filtered', notificationId: null });
    expect(all.body[0].searches[0].reason).toBe('swap offer');

    await get('/api/matches?searchId=not-a-uuid').expect(400);
    await get('/api/matches?all=maybe').expect(400);
  });

  it("never shows another user's flats or searches", async () => {
    await get(`/api/matches?searchId=${freiburg}`, otherCookie).expect(404);
    const { body } = await get('/api/matches?all=true', otherCookie).expect(200);
    expect(body.map((m: { title: string }) => m.title)).toEqual(['others']);
    expect(body[0].searches).toHaveLength(1);
  });
});
