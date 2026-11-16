import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { hashSessionToken, newSessionToken, SESSION_COOKIE } from '../src/auth/session-token.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';

// Runs on the per-run test database with a throwaway key and uploads folder (vitest.config.e2e.ts).

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const pdf = Buffer.from('%PDF-1.7\n1 0 obj << /Title (SCHUFA-Auskunft) >> endobj\n%%EOF\n');

describe('profile and documents (e2e)', () => {
  let app: INestApplication;
  let cookie: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    // A user with a session made directly in the database, so this spec neither needs nor closes
    // sign-up (auth.e2e-spec tests that and may run before or after this file).
    const { db } = app.get(PrismaService);
    const user = await db.user.create({ data: { email: 'docs@example.com', passwordHash: '!test-only' } });
    const token = newSessionToken();
    await db.session.create({
      data: { id: hashSessionToken(token), userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) },
    });
    cookie = `${SESSION_COOKIE}=${token}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['get', '/api/profile'],
    ['get', '/api/documents'],
  ] as const)('%s %s without a session → 401', async (method, path) => {
    await http()[method](path).expect(401);
  });

  it('creates an empty profile, saves it and replaces members', async () => {
    const empty = await http().get('/api/profile').set('Cookie', cookie).expect(200);
    expect(empty.body).toMatchObject({ displayName: null, pets: false, messageLanguage: 'de', members: [] });

    const profile = {
      displayName: 'Tijana & Partner',
      householdSize: 2,
      occupation: 'Software engineer',
      netIncomeEur: 5200,
      moveInDate: '2027-01-01',
      pets: false,
      smoker: false,
      aboutText: 'Ruhiges Paar, Nichtraucher.',
      messageLanguage: 'de',
    };
    await http().put('/api/profile').set('Cookie', cookie).send(profile).expect(200);
    await http().put('/api/profile').set('Cookie', cookie).send({ ...profile, householdSize: 0 }).expect(400);

    const withMembers = await http()
      .put('/api/profile/members')
      .set('Cookie', cookie)
      .send({ members: [{ fullName: 'Tijana', role: 'main applicant' }, { fullName: 'Partner', role: 'partner' }] })
      .expect(200);
    expect(withMembers.body).toMatchObject({ ...profile, members: [{ fullName: 'Partner' }, { fullName: 'Tijana' }] });
  });

  it('stores a PDF encrypted and downloads the original bytes', async () => {
    const uploaded = await http()
      .post('/api/documents')
      .set('Cookie', cookie)
      .field('kind', 'schufa')
      .attach('file', pdf, { filename: '../SCHUFA Auskunft.pdf', contentType: 'application/pdf' })
      .expect(201);
    expect(uploaded.body).toEqual({
      id: expect.any(String),
      kind: 'schufa',
      filename: 'SCHUFA Auskunft.pdf',
      sizeBytes: pdf.length,
      createdAt: expect.any(String),
    });

    // On disk: one file, not a PDF, no readable content.
    const dir = process.env.UPLOADS_DIR as string;
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    const onDisk = await readFile(resolve(dir, files[0]));
    expect(onDisk.subarray(0, 5).toString()).not.toBe('%PDF-');
    expect(onDisk.includes(Buffer.from('SCHUFA'))).toBe(false);

    const list = await http().get('/api/documents').set('Cookie', cookie).expect(200);
    expect(list.body).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toMatch(/storage|sha256/i);

    const download = await http()
      .get(`/api/documents/${uploaded.body.id}/download`)
      .set('Cookie', cookie)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200)
      .expect('Content-Type', 'application/pdf')
      .expect('Cache-Control', 'no-store');
    expect(sha256(download.body as Buffer)).toBe(sha256(pdf));

    await http().delete(`/api/documents/${uploaded.body.id}`).set('Cookie', cookie).expect(204);
    expect(await readdir(dir)).toHaveLength(0);
    await http().get(`/api/documents/${uploaded.body.id}/download`).set('Cookie', cookie).expect(404);
  });

  it('rejects files that are not PDFs', async () => {
    await http()
      .post('/api/documents')
      .set('Cookie', cookie)
      .field('kind', 'income')
      .attach('file', Buffer.from('MZ not a pdf'), { filename: 'x.pdf', contentType: 'application/pdf' })
      .expect(415);
    await http()
      .post('/api/documents')
      .set('Cookie', cookie)
      .field('kind', 'income')
      .attach('file', pdf, { filename: 'x.png', contentType: 'image/png' })
      .expect(415);
  });

  it('rejects files over 10 MB', async () => {
    const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(10 * 1024 * 1024)]);
    await http()
      .post('/api/documents')
      .set('Cookie', cookie)
      .field('kind', 'other')
      .attach('file', big, { filename: 'big.pdf', contentType: 'application/pdf' })
      .expect(413);
  });

  it('rejects an unknown document kind', async () => {
    await http()
      .post('/api/documents')
      .set('Cookie', cookie)
      .field('kind', 'passport-photo')
      .attach('file', pdf, { filename: 'x.pdf', contentType: 'application/pdf' })
      .expect(400);
  });
});
