import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DEFAULT_PORTAL_URLS, MAX_PORTAL_URLS } from '@apartment-hunter/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { hashSessionToken, newSessionToken, SESSION_COOKIE } from '../src/auth/session-token.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';

// F1.6: portal search URLs on the Portals page. Runs on the per-run test database (vitest.config.e2e.ts).

const WG_FREIBURG = 'https://www.wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html';
const WG_EMMENDINGEN = 'https://www.wg-gesucht.de/wohnungen-in-Emmendingen.398.2.1.0.html';

describe('portal URLs (e2e)', () => {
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

  const wg = async (c: string) =>
    ((await http().get('/api/portal-urls').set('Cookie', c).expect(200)).body as { portal: string; urls: string[] }[]).find(
      (p) => p.portal === 'wggesucht',
    );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService).db;
    cookie = await sessionFor('portal-urls@example.com');
    otherCookie = await sessionFor('portal-urls-other@example.com');
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists every crawled portal with its URLs and the defaults; never Immowelt', async () => {
    const { body } = await http().get('/api/portal-urls').set('Cookie', cookie).expect(200);
    expect(body.map((p: { portal: string }) => p.portal)).toEqual(['immoscout24', 'kleinanzeigen', 'wggesucht', 'immosuchmaschine']);
    expect(body[3]).toEqual({ portal: 'immosuchmaschine', urls: [], defaults: [...DEFAULT_PORTAL_URLS.immosuchmaschine] });
  });

  it('replaces a list (trimmed, line breaks removed, duplicates dropped) and keeps it per user', async () => {
    const { body } = await http()
      .put('/api/portal-urls/wggesucht')
      .set('Cookie', cookie)
      .send({ urls: [` ${WG_FREIBURG} `, WG_EMMENDINGEN.replace('Emmendingen', 'Emmen\ndingen'), WG_FREIBURG, ''] })
      .expect(200);
    expect(body.urls).toEqual([WG_FREIBURG, WG_EMMENDINGEN]);

    await http().put('/api/portal-urls/wggesucht').set('Cookie', cookie).send({ urls: [WG_EMMENDINGEN] }).expect(200);
    expect((await wg(cookie))?.urls).toEqual([WG_EMMENDINGEN]);
    expect((await wg(otherCookie))?.urls).toEqual([]);
  });

  it('adds the missing defaults and keeps the own URLs', async () => {
    const { body } = await http().post('/api/portal-urls/wggesucht/defaults').set('Cookie', cookie).expect(200);
    expect(body.urls).toEqual([WG_EMMENDINGEN, ...DEFAULT_PORTAL_URLS.wggesucht]);
    // Twice is harmless.
    await http().post('/api/portal-urls/wggesucht/defaults').set('Cookie', cookie).expect(200);
    expect((await wg(cookie))?.urls).toHaveLength(1 + DEFAULT_PORTAL_URLS.wggesucht.length);
  });

  it.each([
    ['a URL on another site', 'wggesucht', { urls: ['https://www.kleinanzeigen.de/s-wohnung-mieten/freiburg/c203l9364r20'] }],
    ['too many URLs', 'wggesucht', { urls: Array.from({ length: MAX_PORTAL_URLS + 1 }, (_, i) => `${WG_FREIBURG}?p=${i}`) }],
    ['no list', 'wggesucht', {}],
  ])('rejects %s with 400', async (_, portal, body) => {
    await http().put(`/api/portal-urls/${portal}`).set('Cookie', cookie).send(body).expect(400);
  });

  it('only for crawled portals, and only when signed in', async () => {
    await http().put('/api/portal-urls/immowelt').set('Cookie', cookie).send({ urls: [] }).expect(400);
    await http().get('/api/portal-urls').expect(401);
  });
});
