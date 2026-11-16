import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { hashSessionToken, newSessionToken, SESSION_COOKIE } from '../src/auth/session-token.js';
import { configureApp } from '../src/configure-app.js';
import { decryptFile, loadEncryptionKey } from '../src/crypto/file-crypto.js';
import { PrismaService } from '../src/prisma.service.js';

// Runs on the per-run test database with a throwaway APP_ENCRYPTION_KEY (vitest.config.e2e.ts).

const PASSWORD = 'Wg-Secret-Passw0rd!';
const NEW_PASSWORD = 'Another-S3cret?';
const COOKIE_VALUE = 'session-cookie-value-123';

const storageState = {
  cookies: [
    { name: 'X-Client-Id', value: COOKIE_VALUE, domain: '.wg-gesucht.de', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' },
    { name: '_ga', value: 'tracker', domain: '.google.com', path: '/', expires: -1, httpOnly: false, secure: true, sameSite: 'None' },
  ],
  origins: [
    { origin: 'https://www.wg-gesucht.de', localStorage: [{ name: 'consent', value: 'yes' }] },
    { origin: 'https://ads.example.com', localStorage: [{ name: 'id', value: 'x' }] },
  ],
};

describe('portal accounts (e2e)', () => {
  let app: INestApplication;
  let db: PrismaService['db'];
  let cookie: string;
  let otherCookie: string;
  /** Every response body seen, to prove no secret ever leaves the API. */
  const seen: string[] = [];
  const http = () => request(app.getHttpServer());
  const as = (c: string) => ({
    get: (path: string) => http().get(path).set('Cookie', c).then(record),
    put: (path: string, body: object) => http().put(path).set('Cookie', c).send(body).then(record),
    delete: (path: string) => http().delete(path).set('Cookie', c).then(record),
  });
  const record = (res: request.Response) => {
    seen.push(res.text ?? '');
    return res;
  };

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
    cookie = await sessionFor('portals@example.com');
    otherCookie = await sessionFor('portals-other@example.com');
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['get', '/api/portal-accounts'],
    ['put', '/api/portal-accounts/wggesucht'],
    ['put', '/api/portal-accounts/wggesucht/session'],
  ] as const)('%s %s without a session → 401', async (method, path) => {
    await http()[method](path).expect(401);
  });

  it('stores the password encrypted and never returns it', async () => {
    const res = await as(cookie).put('/api/portal-accounts/wggesucht', { username: 'tijana@example.com', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      portal: 'wggesucht',
      username: 'tijana@example.com',
      hasPassword: true,
      hasSession: false,
      status: 'needs_login',
      lastOkAt: null,
    });

    const row = await db.portalAccount.findFirstOrThrow({ where: { portal: 'wggesucht', user: { email: 'portals@example.com' } } });
    const stored = Buffer.from(row.passwordEnc!);
    expect(stored.includes(Buffer.from(PASSWORD))).toBe(false);
    expect(decryptFile(stored, loadEncryptionKey()).toString('utf8')).toBe(PASSWORD);
  });

  it('keeps the stored password when only the username changes, replaces it when a new one is sent', async () => {
    await as(cookie).put('/api/portal-accounts/wggesucht', { username: 'renamed@example.com', password: '' });
    const where = { portal: 'wggesucht', user: { email: 'portals@example.com' } };
    let row = await db.portalAccount.findFirstOrThrow({ where });
    expect(row.username).toBe('renamed@example.com');
    expect(decryptFile(Buffer.from(row.passwordEnc!), loadEncryptionKey()).toString('utf8')).toBe(PASSWORD);

    await as(cookie).put('/api/portal-accounts/wggesucht', { username: 'renamed@example.com', password: NEW_PASSWORD });
    row = await db.portalAccount.findFirstOrThrow({ where });
    expect(decryptFile(Buffer.from(row.passwordEnc!), loadEncryptionKey()).toString('utf8')).toBe(NEW_PASSWORD);
  });

  it('saves the login session encrypted, keeps only the portal’s own cookies, and marks the account ok', async () => {
    const res = await as(cookie).put('/api/portal-accounts/wggesucht/session', storageState);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ portal: 'wggesucht', hasSession: true, status: 'ok' });
    expect(res.body.lastOkAt).not.toBeNull();

    const row = await db.portalAccount.findFirstOrThrow({ where: { portal: 'wggesucht', user: { email: 'portals@example.com' } } });
    const stored = Buffer.from(row.sessionStateEnc!);
    expect(stored.includes(Buffer.from(COOKIE_VALUE))).toBe(false);
    const state = JSON.parse(decryptFile(stored, loadEncryptionKey()).toString('utf8'));
    expect(state.cookies.map((c: { name: string }) => c.name)).toEqual(['X-Client-Id']);
    expect(state.cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Lax' }); // extra fields kept
    expect(state.origins.map((o: { origin: string }) => o.origin)).toEqual(['https://www.wg-gesucht.de']);
  });

  it('accepts a session larger than 100 kB', async () => {
    const big = { ...storageState, origins: [{ origin: 'https://www.wg-gesucht.de', localStorage: [{ name: 'cache', value: 'x'.repeat(300_000) }] }] };
    expect((await as(cookie).put('/api/portal-accounts/wggesucht/session', big)).status).toBe(200);
  });

  it('rejects a session without any cookie of that portal', async () => {
    const res = await as(cookie).put('/api/portal-accounts/immoscout24/session', storageState);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('immobilienscout24.de');
  });

  it.each([
    ['unknown portal', '/api/portal-accounts/craigslist', { username: 'x' }],
    ['empty username', '/api/portal-accounts/kleinanzeigen', { username: ' ' }],
    ['password too long', '/api/portal-accounts/kleinanzeigen', { username: 'x', password: 'p'.repeat(257) }],
  ])('rejects %s with 400', async (_, path, body) => {
    expect((await as(cookie).put(path, body)).status).toBe(400);
  });

  it('forgets the session, then deletes the account', async () => {
    const cleared = await as(cookie).delete('/api/portal-accounts/wggesucht/session');
    expect(cleared.body).toMatchObject({ hasSession: false, hasPassword: true, status: 'needs_login' });

    expect((await as(cookie).delete('/api/portal-accounts/wggesucht')).status).toBe(204);
    expect((await as(cookie).get('/api/portal-accounts')).body).toEqual([]);
    expect((await as(cookie).delete('/api/portal-accounts/wggesucht')).status).toBe(404);
  });

  it("never shows or changes another user's account", async () => {
    await as(cookie).put('/api/portal-accounts/kleinanzeigen', { username: 'mine', password: PASSWORD });
    expect((await as(otherCookie).get('/api/portal-accounts')).body).toEqual([]);
    expect((await as(otherCookie).delete('/api/portal-accounts/kleinanzeigen/session')).status).toBe(404);
    expect((await as(otherCookie).delete('/api/portal-accounts/kleinanzeigen')).status).toBe(404);
    expect((await as(cookie).get('/api/portal-accounts')).body).toHaveLength(1);
  });

  it('never put a password or session cookie into any response', () => {
    const all = seen.join('\n');
    // 'p'.repeat(257) is the over-long password: validation errors must not echo it back either.
    for (const secret of [PASSWORD, NEW_PASSWORD, COOKIE_VALUE, 'p'.repeat(257)]) expect(all).not.toContain(secret);
  });
});
