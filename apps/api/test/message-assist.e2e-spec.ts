import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { hashSessionToken, newSessionToken, SESSION_COOKIE } from '../src/auth/session-token.js';
import { configureApp } from '../src/configure-app.js';
import { MESSAGE_WRITER, type MessageWriter } from '../src/message-assist/message-assist.service.js';
import { PrismaService } from '../src/prisma.service.js';

// F4.7: the own message on the profile and the AI helper, with a fake Claude (no key, no cost).

async function start(writer: MessageWriter | null) {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MESSAGE_WRITER)
    .useValue(writer)
    .compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

async function signedIn(app: INestApplication, email: string): Promise<{ id: string; cookie: string }> {
  const { db } = app.get(PrismaService);
  const user = await db.user.create({ data: { email, passwordHash: '!test-only' } });
  const token = newSessionToken();
  await db.session.create({ data: { id: hashSessionToken(token), userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) } });
  return { id: user.id, cookie: `${SESSION_COOKIE}=${token}` };
}

const profileBody = {
  displayName: 'Anna Beispiel',
  householdSize: 1,
  occupation: 'Lehrerin',
  netIncomeEur: null,
  moveInDate: null,
  pets: false,
  smoker: false,
  aboutText: null,
  messageLanguage: 'de',
};

describe('own message and AI help (e2e)', () => {
  describe('with Claude', () => {
    let app: INestApplication;
    let cookie: string;
    let userId: string;
    const calls: { system: string; prompt: string }[] = [];
    const http = () => request(app.getHttpServer());

    beforeAll(async () => {
      app = await start(async (system, prompt) => {
        calls.push({ system, prompt });
        return 'Guten Tag,\n\nich interessiere mich für „{title}“ in {town}.';
      });
      ({ id: userId, cookie } = await signedIn(app, 'assist@example.com'));
    });

    afterAll(async () => {
      await app.close();
    });

    it('saves the own message, keeps it when a client leaves it out, and clears it when empty', async () => {
      const saved = await http()
        .put('/api/profile')
        .set('Cookie', cookie)
        .send({ ...profileBody, ownMessage: 'Hallo, ich möchte {title} mieten.' })
        .expect(200);
      expect(saved.body.ownMessage).toBe('Hallo, ich möchte {title} mieten.');

      const kept = await http().put('/api/profile').set('Cookie', cookie).send(profileBody).expect(200);
      expect(kept.body.ownMessage).toBe('Hallo, ich möchte {title} mieten.');

      const cleared = await http().put('/api/profile').set('Cookie', cookie).send({ ...profileBody, ownMessage: '  ' }).expect(200);
      expect(cleared.body.ownMessage).toBeNull();
    });

    it('new drafts start from the own message with the flat filled in', async () => {
      const { db } = app.get(PrismaService);
      await http()
        .put('/api/profile')
        .set('Cookie', cookie)
        .send({ ...profileBody, ownMessage: 'Hallo,\nich interessiere mich für „{title}“ in {town}.' })
        .expect(200);
      const search = await db.search.create({ data: { userId, name: 'Own', portals: ['kleinanzeigen'] } });
      const listing = await db.listing.create({
        data: { portal: 'kleinanzeigen', externalId: 'own-1', url: 'https://www.kleinanzeigen.de/s-anzeige/1', title: 'Altbau mit Balkon', city: 'Freiburg' },
      });
      await db.listingMatch.create({ data: { searchId: search.id, listingId: listing.id, decision: 'notify' } });

      const draft = await http().post('/api/applications/draft').set('Cookie', cookie).send({ listingId: listing.id }).expect(200);
      expect(draft.body.message).toBe('Hallo,\nich interessiere mich für „Altbau mit Balkon“ in Freiburg.');
    });

    it('reports AI help as available and returns Claude\'s text', async () => {
      await http().get('/api/message-assist').set('Cookie', cookie).expect(200, { available: true });
      const res = await http()
        .post('/api/message-assist')
        .set('Cookie', cookie)
        .send({ mode: 'write', text: 'ich bin ruhig, arbeite als Lehrerin, suche langfristig', language: 'de' })
        .expect(200);
      expect(res.body.text).toContain('{title}');
      const last = calls.at(-1)!;
      expect(last.prompt).toContain('<notes>');
      expect(last.prompt).toContain('ich bin ruhig');
      expect(last.prompt).toContain('Name: Anna Beispiel');
      expect(last.system).toContain('{title}');
    });

    it('"correct" sends only the text and the target language, not the profile', async () => {
      await http()
        .post('/api/message-assist')
        .set('Cookie', cookie)
        .send({ mode: 'correct', text: 'Ich habe interesse an die Wohnung', language: 'en' })
        .expect(200);
      const last = calls.at(-1)!;
      expect(last.prompt).toContain('read naturally in English');
      expect(last.prompt).not.toContain('Anna Beispiel');
    });

    it('rejects bad input and requests without a session', async () => {
      await http().post('/api/message-assist').send({ mode: 'write', text: 'x', language: 'de' }).expect(401);
      await http().post('/api/message-assist').set('Cookie', cookie).send({ mode: 'poem', text: 'x', language: 'de' }).expect(400);
      await http().post('/api/message-assist').set('Cookie', cookie).send({ mode: 'write', text: '   ', language: 'de' }).expect(400);
      await http().post('/api/message-assist').set('Cookie', cookie).send({ mode: 'write', text: 'x', language: 'xx' }).expect(400);
    });
  });

  describe('without ANTHROPIC_API_KEY', () => {
    let app: INestApplication;
    let cookie: string;

    beforeAll(async () => {
      app = await start(null);
      ({ cookie } = await signedIn(app, 'assist-nokey@example.com'));
    });

    afterAll(async () => {
      await app.close();
    });

    it('reports unavailable and answers 503 with the reason', async () => {
      await request(app.getHttpServer()).get('/api/message-assist').set('Cookie', cookie).expect(200, { available: false });
      const res = await request(app.getHttpServer())
        .post('/api/message-assist')
        .set('Cookie', cookie)
        .send({ mode: 'correct', text: 'Hallo', language: 'de' })
        .expect(503);
      expect(res.body.message).toContain('ANTHROPIC_API_KEY');
    });
  });
});
