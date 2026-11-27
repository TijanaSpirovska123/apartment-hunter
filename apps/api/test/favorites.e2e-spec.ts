import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { hashSessionToken, newSessionToken, SESSION_COOKIE } from '../src/auth/session-token.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';

// F6.2: ★ in the bell moves a flat to Favorites; Delete removes a bell entry. Each flat in one place.

describe('favorites and bell Delete (e2e)', () => {
  let app: INestApplication;
  let db: PrismaService['db'];
  let cookie: string;
  let otherCookie: string;
  let listingA: string;
  let listingB: string;
  let noteA: string;
  let noteB: string;
  const http = () => request(app.getHttpServer());

  async function signedInUser(email: string): Promise<{ id: string; cookie: string }> {
    const user = await db.user.create({ data: { email, passwordHash: '!test-only' } });
    const token = newSessionToken();
    await db.session.create({ data: { id: hashSessionToken(token), userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) } });
    return { id: user.id, cookie: `${SESSION_COOKIE}=${token}` };
  }

  async function notifiedFlat(userId: string, searchId: string, externalId: string) {
    const listing = await db.listing.create({
      data: {
        portal: 'wggesucht',
        externalId,
        url: `https://www.wg-gesucht.de/${externalId}.html`,
        title: `Wohnung ${externalId}`,
        city: 'Freiburg',
        rooms: 2,
        warmRentEur: 900,
        imageUrls: ['https://img.example/a.jpg'],
      },
    });
    const match = await db.listingMatch.create({ data: { searchId, listingId: listing.id, decision: 'notify' } });
    const note = await db.notification.create({ data: { userId, kind: 'match', title: listing.title, matchId: match.id } });
    return { listingId: listing.id, noteId: note.id };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService).db;
    const me = await signedInUser('fav@example.com');
    cookie = me.cookie;
    otherCookie = (await signedInUser('fav-other@example.com')).cookie;
    const search = await db.search.create({ data: { userId: me.id, name: 'Freiburg WG', portals: ['wggesucht'] } });
    ({ listingId: listingA, noteId: noteA } = await notifiedFlat(me.id, search.id, 'fav-a'));
    ({ listingId: listingB, noteId: noteB } = await notifiedFlat(me.id, search.id, 'fav-b'));
  });

  afterAll(async () => {
    await app.close();
  });

  it('starts empty, with both flats in the bell', async () => {
    await http().get('/api/favorites').set('Cookie', cookie).expect(200, []);
    const bell = await http().get('/api/notifications').set('Cookie', cookie).expect(200);
    expect(bell.body.items.map((n: { id: string }) => n.id).sort()).toEqual([noteA, noteB].sort());
    expect(bell.body.unread).toBe(2);
  });

  it('★ moves a flat to Favorites and out of the bell; pressing it twice is harmless', async () => {
    const res = await http().post('/api/favorites').set('Cookie', cookie).send({ listingId: listingA }).expect(200);
    expect(res.body).toMatchObject({
      listingId: listingA,
      title: 'Wohnung fav-a',
      portal: 'wggesucht',
      warmRentEur: 900,
      rooms: 2,
      city: 'Freiburg',
      imageUrl: 'https://img.example/a.jpg',
      searchNames: ['Freiburg WG'],
      applicationStatus: null,
      gone: false,
    });
    await http().post('/api/favorites').set('Cookie', cookie).send({ listingId: listingA }).expect(200);

    const favorites = await http().get('/api/favorites').set('Cookie', cookie).expect(200);
    expect(favorites.body.map((f: { listingId: string }) => f.listingId)).toEqual([listingA]);
    const bell = await http().get('/api/notifications').set('Cookie', cookie).expect(200);
    expect(bell.body.items.map((n: { id: string }) => n.id)).toEqual([noteB]);
    expect(bell.body.unread).toBe(1);
  });

  it('Delete removes a bell entry and it does not come back', async () => {
    await http().delete(`/api/notifications/${noteB}`).set('Cookie', cookie).expect(204);
    const bell = await http().get('/api/notifications').set('Cookie', cookie).expect(200);
    expect(bell.body.items).toEqual([]);
    await http().get('/api/notifications/unread-count').set('Cookie', cookie).expect(200, { unread: 0 });
    await http().delete(`/api/notifications/${noteB}`).set('Cookie', cookie).expect(404);
  });

  it('removes a favorite', async () => {
    await http().delete(`/api/favorites/${listingA}`).set('Cookie', cookie).expect(204);
    await http().get('/api/favorites').set('Cookie', cookie).expect(200, []);
    await http().delete(`/api/favorites/${listingA}`).set('Cookie', cookie).expect(404);
  });

  it("keeps users apart: nobody can star or delete another user's flats", async () => {
    await http().post('/api/favorites').set('Cookie', otherCookie).send({ listingId: listingB }).expect(404);
    await http().delete(`/api/notifications/${noteA}`).set('Cookie', otherCookie).expect(404);
    await http().get('/api/favorites').set('Cookie', otherCookie).expect(200, []);
  });

  it('rejects bad input and requests without a session', async () => {
    await http().get('/api/favorites').expect(401);
    await http().post('/api/favorites').set('Cookie', cookie).send({ listingId: 'nope' }).expect(400);
  });
});
