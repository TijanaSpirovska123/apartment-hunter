import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';

// Runs against the separate test database (see vitest.config.e2e.ts), never the dev one.

describe('auth (e2e)', () => {
  let app: INestApplication;
  const owner = { email: 'Owner@Example.com', password: 'a long enough password' };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  function sessionCookie(res: request.Response): string {
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const cookie = cookies.find((c) => c.startsWith('ah_session='));
    if (!cookie) throw new Error('no session cookie');
    return cookie;
  }

  it.each([
    ['get', '/api/auth/me'],
    ['post', '/api/auth/sign-out'],
  ] as const)('%s %s without a session → 401', async (method, path) => {
    await http()[method](path).expect(401);
  });

  it('keeps health and auth status public', async () => {
    await http().get('/api/health').expect(200);
    await http().get('/api/auth/status').expect(200, { signUpOpen: true });
  });

  it('rejects a short password and a bad e-mail with 400', async () => {
    await http().post('/api/auth/sign-up').send({ email: owner.email, password: 'short' }).expect(400);
    await http().post('/api/auth/sign-up').send({ email: 'not-an-email', password: owner.password }).expect(400);
  });

  it('signs up the first user; sign-up stays open for more', async () => {
    const res = await http().post('/api/auth/sign-up').send(owner).expect(201);
    expect(res.body).toEqual({ id: expect.any(String), email: 'owner@example.com' });

    const cookie = sessionCookie(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    await http().get('/api/auth/status').expect(200, { signUpOpen: true });
  });

  it('signs up a second user with their own session and data; the same e-mail twice is refused', async () => {
    await http().post('/api/auth/sign-up').send(owner).expect(409);
    const second = { email: 'second@example.com', password: 'another long password' };
    const res = await http().post('/api/auth/sign-up').send(second).expect(201);
    const cookie = sessionCookie(res).split(';')[0];
    await http().get('/api/auth/me').set('Cookie', cookie).expect(200, { id: res.body.id, email: second.email });
    const searches = await http().get('/api/searches').set('Cookie', cookie).expect(200);
    expect(searches.body).toEqual([]);
  });

  it('SIGN_UP=closed closes sign-up once an account exists', async () => {
    process.env.SIGN_UP = 'closed';
    try {
      await http().get('/api/auth/status').expect(200, { signUpOpen: false });
      await http().post('/api/auth/sign-up').send({ email: 'third@example.com', password: owner.password }).expect(403);
    } finally {
      delete process.env.SIGN_UP;
    }
  });

  it('signs in, reads /me, signs out, and the old cookie stops working', async () => {
    await http().post('/api/auth/sign-in').send({ ...owner, password: 'wrong password!!' }).expect(401);

    const res = await http().post('/api/auth/sign-in').send(owner).expect(200);
    const cookie = sessionCookie(res).split(';')[0];

    await http().get('/api/auth/me').set('Cookie', cookie).expect(200, { id: res.body.id, email: 'owner@example.com' });
    await http().post('/api/auth/sign-out').set('Cookie', cookie).expect(204);
    await http().get('/api/auth/me').set('Cookie', cookie).expect(401);
  });

  it('never accepts the seeded demo user', async () => {
    await http()
      .post('/api/auth/sign-in')
      .send({ email: 'demo@apartment-hunter.local', password: '!login-disabled' })
      .expect(401);
  });
});
