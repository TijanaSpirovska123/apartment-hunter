import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { hashSessionToken, newSessionToken, SESSION_COOKIE } from '../src/auth/session-token.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';

// Runs on the per-run test database (vitest.config.e2e.ts).

const freiburgArea = {
  name: 'Freiburg + Umland',
  active: true,
  minRooms: 2.5,
  maxRooms: 4,
  minM2: 60,
  maxM2: null,
  minRentEur: null,
  maxRentEur: 1400,
  areaPlaces: ['Freiburg im Breisgau', 'Denzlingen', 'Emmendingen'],
  areaZips: ['79312', '79211', '79098', '79098'],
  description: 'Balkon, ruhig, nahe S-Bahn',
  portals: ['immoscout24', 'wggesucht'],
  checkInterval: '4min',
  autoApply: false,
  minScore: 70,
};

describe('searches (e2e)', () => {
  let app: INestApplication;
  let db: PrismaService['db'];
  let cookie: string;
  let otherCookie: string;
  const http = () => request(app.getHttpServer());

  async function sessionFor(email: string): Promise<string> {
    const user = await db.user.create({ data: { email, passwordHash: '!test-only' } });
    const token = newSessionToken();
    await db.session.create({
      data: { id: hashSessionToken(token), userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) },
    });
    return `${SESSION_COOKIE}=${token}`;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService).db;
    cookie = await sessionFor('searches@example.com');
    otherCookie = await sessionFor('someone-else@example.com');
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['get', '/api/searches'],
    ['post', '/api/searches'],
  ] as const)('%s %s without a session → 401', async (method, path) => {
    await http()[method](path).expect(401);
  });

  it('creates, lists, reads, updates, pauses and deletes a search', async () => {
    const created = await http().post('/api/searches').set('Cookie', cookie).send(freiburgArea).expect(201);
    const id = created.body.id as string;
    expect(created.body).toMatchObject({
      ...freiburgArea,
      areaZips: ['79098', '79211', '79312'], // de-duplicated and sorted
      lastCrawlAt: null,
      matchCount: 0,
    });

    const list = await http().get('/api/searches').set('Cookie', cookie).expect(200);
    expect(list.body.map((s: { id: string }) => s.id)).toEqual([id]);

    const updated = await http()
      .put(`/api/searches/${id}`)
      .set('Cookie', cookie)
      .send({ ...freiburgArea, checkInterval: 'hourly', maxRentEur: null, portals: ['wggesucht'] })
      .expect(200);
    expect(updated.body).toMatchObject({ checkInterval: 'hourly', maxRentEur: null, portals: ['wggesucht'] });
    expect(updated.body).not.toHaveProperty('portalSearchUrls'); // F1.6: URLs are on the Portals page

    const paused = await http().patch(`/api/searches/${id}/active`).set('Cookie', cookie).send({ active: false }).expect(200);
    expect(paused.body.active).toBe(false);

    await http().delete(`/api/searches/${id}`).set('Cookie', cookie).expect(204);
    await http().get(`/api/searches/${id}`).set('Cookie', cookie).expect(404);
  });

  it('defaults to every 4 min when the owner keeps the default', async () => {
    const created = await http().post('/api/searches').set('Cookie', cookie).send(freiburgArea).expect(201);
    expect((await db.search.findUniqueOrThrow({ where: { id: created.body.id } })).checkInterval).toBe('4min');
  });

  it('shows the last crawl time and counts notified matches only', async () => {
    const { body } = await http().post('/api/searches').set('Cookie', cookie).send(freiburgArea).expect(201);
    const listing = (n: number) =>
      db.listing.create({ data: { portal: 'wggesucht', externalId: `stats-${n}`, url: `https://www.wg-gesucht.de/${n}`, title: `Flat ${n}` } });
    const [a, b, c] = await Promise.all([listing(1), listing(2), listing(3)]);
    await db.listingMatch.createMany({
      data: [
        { searchId: body.id, listingId: a.id, decision: 'notify' },
        { searchId: body.id, listingId: b.id, decision: 'auto_apply' },
        { searchId: body.id, listingId: c.id, decision: 'skip' },
      ],
    });
    const startedAt = new Date('2026-11-16T09:00:00Z');
    await db.crawlRun.createMany({
      data: [
        { portal: 'wggesucht', searchId: body.id, startedAt: new Date('2026-11-16T08:56:00Z'), status: 'ok' },
        { portal: 'wggesucht', searchId: body.id, startedAt, status: 'ok' },
      ],
    });

    const read = await http().get(`/api/searches/${body.id}`).set('Cookie', cookie).expect(200);
    expect(read.body).toMatchObject({ matchCount: 2, lastCrawlAt: startedAt.toISOString() });
  });

  it.each([
    ['empty name', { name: '  ' }],
    ['min above max', { minRooms: 4, maxRooms: 2 }],
    ['rent min above max', { minRentEur: 1500, maxRentEur: 900 }],
    ['rooms not in half steps', { minRooms: 2.3 }],
    ['unknown interval', { checkInterval: '1min' }],
    ['no portal', { portals: [] }],
    ['unknown portal', { portals: ['craigslist'] }],
    ['bad postcode', { areaZips: ['7909'] }],
    ['score over 100', { minScore: 101 }],
  ])('rejects %s with 400', async (_, change) => {
    await http().post('/api/searches').set('Cookie', cookie).send({ ...freiburgArea, ...change }).expect(400);
  });

  it("never shows or changes another user's search", async () => {
    const { body } = await http().post('/api/searches').set('Cookie', cookie).send(freiburgArea).expect(201);
    const theirs = await http().get('/api/searches').set('Cookie', otherCookie).expect(200);
    expect(theirs.body).toEqual([]);
    await http().get(`/api/searches/${body.id}`).set('Cookie', otherCookie).expect(404);
    await http().put(`/api/searches/${body.id}`).set('Cookie', otherCookie).send(freiburgArea).expect(404);
    await http().patch(`/api/searches/${body.id}/active`).set('Cookie', otherCookie).send({ active: false }).expect(404);
    await http().delete(`/api/searches/${body.id}`).set('Cookie', otherCookie).expect(404);
    await http().get(`/api/searches/${body.id}`).set('Cookie', cookie).expect(200);
  });

  describe('place and radius (F1.7)', () => {
    const leipzig = { zip: '04109', name: 'Leipzig', lat: 51.342, lng: 12.3747 };

    it('stores the place and radius and gives them back', async () => {
      const { body } = await http()
        .post('/api/searches')
        .set('Cookie', cookie)
        .send({ ...freiburgArea, name: 'Leipzig', areaPlaces: [], areaZips: [], place: leipzig, radiusKm: 10 })
        .expect(201);
      expect(body).toMatchObject({ place: leipzig, radiusKm: 10 });
      const cleared = await http()
        .put(`/api/searches/${body.id}`)
        .set('Cookie', cookie)
        .send({ ...freiburgArea, place: null, radiusKm: null })
        .expect(200);
      expect(cleared.body).toMatchObject({ place: null, radiusKm: null });
    });

    it.each([
      ['a place without a radius', { place: leipzig, radiusKm: null }],
      ['a radius without a place', { place: null, radiusKm: 10 }],
      ['a place outside Germany', { place: { ...leipzig, lat: 40 }, radiusKm: 10 }],
      ['a radius over 200 km', { place: leipzig, radiusKm: 500 }],
    ])('rejects %s with 400', async (_, change) => {
      await http().post('/api/searches').set('Cookie', cookie).send({ ...freiburgArea, ...change }).expect(400);
    });

    it('previews the URLs a place reads; Kleinanzeigen is looked up on the first check', async () => {
      const { body } = await http()
        .post('/api/searches/preview-sources')
        .set('Cookie', cookie)
        .send({ portals: ['immoscout24', 'wggesucht', 'kleinanzeigen'], place: leipzig, radiusKm: 10 })
        .expect(200);
      expect(body.sources).toEqual(
        expect.arrayContaining([
          {
            portal: 'immoscout24',
            url: 'https://www.immobilienscout24.de/Suche/radius/wohnung-mieten?geocoordinates=51.34200;12.37470;10.0',
            origin: 'place',
          },
          { portal: 'wggesucht', url: 'https://www.wg-gesucht.de/wohnungen-in-Leipzig.77.2.1.0.html', origin: 'place' },
        ]),
      );
      expect(body.pending).toEqual(['kleinanzeigen']);
    });

    it('finds places by postcode or town name', async () => {
      const { body } = await http().get('/api/places?q=04109').set('Cookie', cookie).expect(200);
      expect(body[0]).toMatchObject({ zip: '04109', name: 'Leipzig', label: '04109 Leipzig' });
      await http().get('/api/places?q=04109').expect(401);
    });

    it('lists the towns and postcodes inside a radius, nearest first', async () => {
      const { body } = await http().get('/api/places/nearby?lat=51.342&lng=12.3747&radiusKm=10').set('Cookie', cookie).expect(200);
      expect(body[0]).toMatchObject({ name: 'Leipzig', km: 0 });
      expect(body[0].zips).toContain('04109');
      expect(body.some((t: { name: string }) => t.name === 'Markkleeberg')).toBe(true);
      await http().get('/api/places/nearby?lat=40&lng=12&radiusKm=10').set('Cookie', cookie).expect(400);
    });
  });
});
