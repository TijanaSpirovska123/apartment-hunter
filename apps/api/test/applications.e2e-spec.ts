import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import request from 'supertest';
import { encryptFile, loadEncryptionKey } from '@apartment-hunter/db';
import { APPLY_PORTALS, type Portal } from '@apartment-hunter/shared';
import { AppModule } from '../src/app.module.js';
import { hashSessionToken, newSessionToken, SESSION_COOKIE } from '../src/auth/session-token.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';

// F4.1 on the per-run test database (vitest.config.e2e.ts): drafts with the template message, no AI.

describe('applications (e2e)', () => {
  let app: INestApplication;
  let db: PrismaService['db'];
  let cookie: string;
  let otherCookie: string;
  let listingId: string;
  let unmatchedId: string;
  let docs: Record<string, string>;
  let userId: string;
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
    const me = await signedInUser('apply@example.com');
    cookie = me.cookie;
    userId = me.id;
    otherCookie = (await signedInUser('apply-other@example.com')).cookie;

    const profile = await db.applicantProfile.create({
      data: { userId: me.id, displayName: 'Anna Beispiel', householdSize: 1, occupation: 'Lehrerin', moveInDate: new Date('2027-02-01') },
    });
    const doc = (kind: string) =>
      db.document.create({
        data: { profileId: profile.id, kind, filename: `${kind}.pdf`, mime: 'application/pdf', sizeBytes: 1, storageKey: kind, sha256: kind },
      });
    docs = { schufa: (await doc('schufa')).id, income: (await doc('income')).id, other: (await doc('other')).id };

    const search = await db.search.create({ data: { userId: me.id, name: 'Freiburg', portals: ['wggesucht'] } });
    const listing = (n: string) =>
      db.listing.create({ data: { portal: 'wggesucht', externalId: `apply-${n}`, url: `https://www.wg-gesucht.de/${n}.html`, title: `Wohnung ${n}`, city: 'Freiburg' } });
    listingId = (await listing('a')).id;
    await db.listingMatch.create({ data: { searchId: search.id, listingId, decision: 'notify' } });
    unmatchedId = (await listing('b')).id; // none of the user's searches checked it
  });

  afterAll(async () => {
    await app.close();
  });

  it('without a session → 401', async () => {
    await http().post('/api/applications/draft').send({ listingId }).expect(401);
  });

  it('creates a draft with the template message and the documents (not "other"), once per flat', async () => {
    const { body } = await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId }).expect(200);
    expect(body).toMatchObject({ listingId, listingTitle: 'Wohnung a', portal: 'wggesucht', mode: 'one_tap', status: 'draft' });
    expect(body.message).toContain('„Wohnung a“ in Freiburg');
    expect(body.message).toContain('Mein Name ist Anna Beispiel. Ich ziehe allein ein. Beruflich bin ich als Lehrerin tätig.');
    expect(body.message).toContain('Ein Einzug wäre ab dem 01.02.2027 möglich.');
    expect(body.message).toContain('Einkommensnachweise und SCHUFA-Auskunft');
    expect(body.documentIds.toSorted()).toEqual([docs.schufa, docs.income].toSorted());

    const again = await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId }).expect(200);
    expect(again.body.id).toBe(body.id);

    const matches = await http().get('/api/matches').set('Cookie', cookie).expect(200);
    expect(matches.body.find((m: { listingId: string }) => m.listingId === listingId).status).toBe('draft');
  });

  it('saves edits and the chosen documents; regenerate writes the template again', async () => {
    const { body: draft } = await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId });
    const edited = await http()
      .put(`/api/applications/${draft.id}`)
      .set('Cookie', cookie)
      .send({ message: '  Hallo, ich hätte Interesse.  ', documentIds: [docs.schufa] })
      .expect(200);
    expect(edited.body).toMatchObject({ message: 'Hallo, ich hätte Interesse.', documentIds: [docs.schufa] });

    await http().put(`/api/applications/${draft.id}`).set('Cookie', cookie).send({ message: 'x'.repeat(1201), documentIds: [] }).expect(400);
    await http().put(`/api/applications/${draft.id}`).set('Cookie', cookie).send({ message: '', documentIds: [] }).expect(400);

    const fresh = await http().post(`/api/applications/${draft.id}/regenerate`).set('Cookie', cookie).send({}).expect(200);
    expect(fresh.body.message).toContain('Folgende Unterlagen liegen bereit und sende ich Ihnen gern zu: SCHUFA-Auskunft.');
    expect(fresh.body.documentIds).toEqual([docs.schufa]);

    // With the documents ticked in the dialog right now.
    const withIncome = await http()
      .post(`/api/applications/${draft.id}/regenerate`)
      .set('Cookie', cookie)
      .send({ documentIds: [docs.income] })
      .expect(200);
    expect(withIncome.body).toMatchObject({ documentIds: [docs.income] });
    expect(withIncome.body.message).toContain('gern zu: Einkommensnachweise.');
  });

  it('only drafts can be changed or discarded', async () => {
    const { body: draft } = await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId });
    await db.application.update({ where: { id: draft.id }, data: { status: 'sent' } });
    await http().put(`/api/applications/${draft.id}`).set('Cookie', cookie).send({ message: 'Hallo', documentIds: [] }).expect(409);
    await http().delete(`/api/applications/${draft.id}`).set('Cookie', cookie).expect(409);

    await db.application.update({ where: { id: draft.id }, data: { status: 'draft' } });
    await http().delete(`/api/applications/${draft.id}`).set('Cookie', cookie).expect(204);
    await http().get(`/api/applications/${draft.id}`).set('Cookie', cookie).expect(404);
  });

  it("no drafts for flats none of the user's searches found, and never for another user's", async () => {
    await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId: unmatchedId }).expect(404);
    await http().post('/api/applications/draft').set('Cookie', otherCookie).send({ listingId }).expect(404);

    const { body: draft } = await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId });
    await http().get(`/api/applications/${draft.id}`).set('Cookie', otherCookie).expect(404);
    await http().put(`/api/applications/${draft.id}`).set('Cookie', otherCookie).send({ message: 'x', documentIds: [] }).expect(404);
    await http()
      .put(`/api/applications/${draft.id}`)
      .set('Cookie', cookie)
      .send({ message: 'Hallo', documentIds: ['00000000-0000-4000-8000-000000000000'] })
      .expect(422);
  });

  describe('sending (F4.2)', () => {
    const supported = APPLY_PORTALS as Portal[];
    const original = [...supported];
    afterEach(() => {
      supported.splice(0, supported.length, ...original);
    });

    it('Send is refused with a clear reason while the portal has no sender yet', async () => {
      supported.length = 0;
      const { body: draft } = await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId });
      expect(draft).toMatchObject({ sendByHand: true, listingUrl: 'https://www.wg-gesucht.de/a.html' });
      expect(draft.sendBlockedReason).toContain('The app cannot send on wggesucht yet');
      const res = await http().post(`/api/applications/${draft.id}/send`).set('Cookie', cookie).send({ message: 'Hallo', documentIds: [] }).expect(422);
      expect(res.body.message).toContain('Mark as sent');
    });

    it('F4.4: without a sender the owner sends by hand and marks it sent (final text kept, no queue)', async () => {
      supported.length = 0;
      const { body: draft } = await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId });
      const body = { message: 'Hallo, von Hand gesendet.', documentIds: [docs.income] };
      await http().post(`/api/applications/${draft.id}/mark-sent`).set('Cookie', otherCookie).send(body).expect(404);
      await http().post(`/api/applications/${draft.id}/mark-sent`).set('Cookie', cookie).send({ message: '', documentIds: [] }).expect(400);

      const marked = await http().post(`/api/applications/${draft.id}/mark-sent`).set('Cookie', cookie).send(body).expect(200);
      expect(marked.body).toMatchObject({ status: 'sent', mode: 'manual', message: body.message, documentIds: [docs.income], queuedAt: null });
      expect(marked.body.sentAt).not.toBeNull();
      await http().post(`/api/applications/${draft.id}/mark-sent`).set('Cookie', cookie).send(body).expect(409);
      await http().delete(`/api/applications/${draft.id}`).set('Cookie', cookie).expect(409); // the record stays
      await db.application.delete({ where: { id: draft.id } });
    });

    it('F4.4: mark-sent is refused on a portal the app sends on itself', async () => {
      const { body: draft } = await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId });
      expect(draft.sendByHand).toBe(false);
      const res = await http().post(`/api/applications/${draft.id}/mark-sent`).set('Cookie', cookie).send({ message: 'Hallo', documentIds: [] }).expect(422);
      expect(res.body.message).toContain('Use Send');
    });

    it('needs a saved login session on the portal, then queues it; cancel takes it back to draft', async () => {
      const { body: draft } = await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId });
      expect(draft.sendBlockedReason).toContain('pnpm portal-login wggesucht');
      await http().post(`/api/applications/${draft.id}/send`).set('Cookie', cookie).send({ message: 'Hallo', documentIds: [] }).expect(422);

      await db.portalAccount.create({ data: { userId, portal: 'wggesucht', sessionStateEnc: new Uint8Array([1]) } });
      const sent = await http()
        .post(`/api/applications/${draft.id}/send`)
        .set('Cookie', cookie)
        .send({ message: 'Hallo, ich hätte Interesse.', documentIds: [docs.schufa] })
        .expect(200);
      expect(sent.body).toMatchObject({ status: 'queued', message: 'Hallo, ich hätte Interesse.', documentIds: [docs.schufa], sendBlockedReason: null });
      expect(sent.body.queuedAt).not.toBeNull();
      await http().put(`/api/applications/${draft.id}`).set('Cookie', cookie).send({ message: 'x', documentIds: [] }).expect(409);
      await http().post(`/api/applications/${draft.id}/cancel`).set('Cookie', otherCookie).expect(404);

      const back = await http().post(`/api/applications/${draft.id}/cancel`).set('Cookie', cookie).expect(200);
      expect(back.body).toMatchObject({ status: 'draft', queuedAt: null });
      await http().post(`/api/applications/${draft.id}/cancel`).set('Cookie', cookie).expect(409);

      // Once the worker has started sending, it can no longer be cancelled.
      await db.application.update({ where: { id: draft.id }, data: { status: 'sending' } });
      await http().post(`/api/applications/${draft.id}/cancel`).set('Cookie', cookie).expect(409);
      await db.application.update({ where: { id: draft.id }, data: { status: 'draft' } });
    });

    it('the kill switch can be read and switched', async () => {
      await http().get('/api/sending').expect(401);
      expect((await http().get('/api/sending').set('Cookie', cookie).expect(200)).body).toEqual({ paused: false, maxPerHour: 10, portals: ['wggesucht'] });
      const paused = await http().put('/api/sending').set('Cookie', cookie).send({ paused: true }).expect(200);
      expect(paused.body.paused).toBe(true);
      expect((await db.setting.findUniqueOrThrow({ where: { key: 'applying_paused' } })).value).toBe(true);
      await http().put('/api/sending').set('Cookie', cookie).send({ paused: false }).expect(200);
      await http().put('/api/sending').set('Cookie', cookie).send({ paused: 'no' }).expect(400);
    });

    it('F4.6: lists applications with documents and screenshot; a failed one can be sent again, once', async () => {
      const { body: draft } = await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId });
      const png = Buffer.from('89504e470d0a1a0a-fake-png');
      const screenshotKey = 'screenshots/e2e-test.bin';
      await mkdir(resolve(process.env.UPLOADS_DIR as string, 'screenshots'), { recursive: true });
      await writeFile(resolve(process.env.UPLOADS_DIR as string, screenshotKey), encryptFile(png, loadEncryptionKey()));
      await db.application.update({
        where: { id: draft.id },
        data: { status: 'failed', error: 'Validation error on the form', documentIds: [docs.schufa], screenshotKey, startedAt: new Date() },
      });

      await http().get('/api/applications').expect(401);
      const { body: list } = await http().get('/api/applications').set('Cookie', cookie).expect(200);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        id: draft.id,
        listingTitle: 'Wohnung a',
        city: 'Freiburg',
        status: 'failed',
        error: 'Validation error on the form',
        hasScreenshot: true,
        documents: [{ id: docs.schufa, kind: 'schufa', filename: 'schufa.pdf' }],
      });
      expect((await http().get('/api/applications').set('Cookie', otherCookie).expect(200)).body).toEqual([]);

      const shot = await http().get(`/api/applications/${draft.id}/screenshot`).set('Cookie', cookie).expect(200);
      expect(shot.headers['content-type']).toBe('image/png');
      expect(shot.headers['cache-control']).toBe('no-store');
      expect(Buffer.from(shot.body).equals(png)).toBe(true);
      await http().get(`/api/applications/${draft.id}/screenshot`).set('Cookie', otherCookie).expect(404);

      await http().post(`/api/applications/${draft.id}/retry`).set('Cookie', otherCookie).expect(404);
      const again = await http().post(`/api/applications/${draft.id}/retry`).set('Cookie', cookie).expect(200);
      expect(again.body).toMatchObject({ status: 'queued', error: null });
      await http().post(`/api/applications/${draft.id}/retry`).set('Cookie', cookie).expect(409);
      await db.application.delete({ where: { id: draft.id } });
      // The uploads folder is shared with the profile tests, which count its files.
      await rm(resolve(process.env.UPLOADS_DIR as string, 'screenshots'), { recursive: true, force: true });
    });
  });
});
