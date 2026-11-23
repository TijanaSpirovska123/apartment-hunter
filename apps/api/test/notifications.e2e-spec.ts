import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { hashSessionToken, newSessionToken, SESSION_COOKIE } from '../src/auth/session-token.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';

// F3.3 on the per-run test database (vitest.config.e2e.ts). The worker writes notifications; here we read them.

describe('notifications (e2e)', () => {
  let app: INestApplication;
  let db: PrismaService['db'];
  let cookie: string;
  let otherCookie: string;
  let userId: string;
  let matchNote: string;
  let alertNote: string;
  let olderNote: string;
  const http = () => request(app.getHttpServer());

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
    const me = await signedInUser('bell@example.com');
    userId = me.id;
    cookie = me.cookie;
    otherCookie = (await signedInUser('bell-other@example.com')).cookie;

    const search = await db.search.create({ data: { userId, name: 'Freiburg', portals: ['kleinanzeigen'] } });
    const listing = await db.listing.create({
      data: {
        portal: 'kleinanzeigen',
        externalId: 'bell-1',
        url: 'https://www.kleinanzeigen.de/s-anzeige/bell-1',
        title: '2-Zimmer-Wohnung in Freiburg',
        zip: '79102',
        city: 'Freiburg',
        rooms: 2,
        m2: 55.5,
        coldRentEur: 800,
        warmRentEur: 950,
        imageUrls: ['https://img.example/1.jpg', 'https://img.example/2.jpg'],
      },
    });
    const match = await db.listingMatch.create({
      data: { searchId: search.id, listingId: listing.id, decision: 'notify', reasons: { reason: 'Passed your search filters.' } },
    });
    const t = (min: number) => new Date(Date.UTC(2026, 10, 23, 9, min));
    olderNote = (
      await db.notification.create({ data: { userId, kind: 'portal_ok', title: 'wggesucht works again', body: 'ok', createdAt: t(0) } })
    ).id;
    matchNote = (
      await db.notification.create({
        data: { userId, kind: 'match', title: listing.title, body: 'Passed your search filters.', matchId: match.id, createdAt: t(5) },
      })
    ).id;
    alertNote = (
      await db.notification.create({
        data: { userId, kind: 'portal_blocked', title: 'immoscout24 blocked us', body: 'Paused until 10:35.', createdAt: t(10) },
      })
    ).id;
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['get', '/api/notifications'],
    ['get', '/api/notifications/unread-count'],
    ['post', '/api/notifications/read-all'],
  ] as const)('%s %s without a session → 401', async (method, path) => {
    await http()[method](path).expect(401);
  });

  it('lists the newest first with the flat details, and counts unread', async () => {
    const { body } = await http().get('/api/notifications').set('Cookie', cookie).expect(200);
    expect(body.unread).toBe(3);
    expect(body.items.map((n: { id: string }) => n.id)).toEqual([alertNote, matchNote, olderNote]);
    expect(body.items[1]).toEqual({
      id: matchNote,
      kind: 'match',
      title: '2-Zimmer-Wohnung in Freiburg',
      body: 'Passed your search filters.',
      createdAt: '2026-11-23T09:05:00.000Z',
      readAt: null,
      action: null,
      searchName: 'Freiburg',
      score: null,
      listing: {
        listingId: expect.any(String),
        portal: 'kleinanzeigen',
        url: 'https://www.kleinanzeigen.de/s-anzeige/bell-1',
        imageUrl: 'https://img.example/1.jpg',
        warmRentEur: 950,
        coldRentEur: 800,
        m2: 55.5,
        rooms: 2,
        zip: '79102',
        city: 'Freiburg',
      },
    });
    expect(body.items[0]).toMatchObject({ kind: 'portal_blocked', listing: null, searchName: null });
    expect((await http().get('/api/notifications/unread-count').set('Cookie', cookie).expect(200)).body).toEqual({ unread: 3 });
  });

  it('marks one read and unread again', async () => {
    const read = await http().patch(`/api/notifications/${alertNote}/read`).set('Cookie', cookie).send({ read: true }).expect(200);
    expect(read.body.readAt).not.toBeNull();
    expect((await http().get('/api/notifications/unread-count').set('Cookie', cookie)).body.unread).toBe(2);

    const unread = await http().patch(`/api/notifications/${alertNote}/read`).set('Cookie', cookie).send({ read: false }).expect(200);
    expect(unread.body.readAt).toBeNull();
    await http().patch(`/api/notifications/${alertNote}/read`).set('Cookie', cookie).send({ read: 'yes' }).expect(400);
  });

  it('Open / Skip on a flat is stored and marks it read; alerts have no actions', async () => {
    const opened = await http().post(`/api/notifications/${matchNote}/action`).set('Cookie', cookie).send({ action: 'open' }).expect(200);
    expect(opened.body).toMatchObject({ action: 'open' });
    expect(opened.body.readAt).not.toBeNull();
    const row = await db.notification.findUniqueOrThrow({ where: { id: matchNote } });
    expect(row.actedAt).not.toBeNull();

    await http().post(`/api/notifications/${matchNote}/action`).set('Cookie', cookie).send({ action: 'delete' }).expect(400);
    await http().post(`/api/notifications/${alertNote}/action`).set('Cookie', cookie).send({ action: 'skip' }).expect(404);
  });

  it('mark all as read', async () => {
    const { body } = await http().post('/api/notifications/read-all').set('Cookie', cookie).expect(200);
    expect(body.marked).toBe(2); // the flat was already read by Open
    expect((await http().get('/api/notifications/unread-count').set('Cookie', cookie)).body.unread).toBe(0);
  });

  it("never shows or changes another user's notifications", async () => {
    expect((await http().get('/api/notifications').set('Cookie', otherCookie).expect(200)).body).toEqual({ items: [], unread: 0 });
    await http().patch(`/api/notifications/${matchNote}/read`).set('Cookie', otherCookie).send({ read: false }).expect(404);
    await http().post(`/api/notifications/${matchNote}/action`).set('Cookie', otherCookie).send({ action: 'skip' }).expect(404);
    await http().post('/api/notifications/read-all').set('Cookie', otherCookie).expect(200);
    expect((await db.notification.findUniqueOrThrow({ where: { id: matchNote } })).action).toBe('open');
  });
});
