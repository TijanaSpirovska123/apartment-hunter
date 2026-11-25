import { createPrismaClient, type PrismaClient } from '@apartment-hunter/db';
import { matchListing } from '../src/matching/matcher.js';
import type { Scorer } from '../src/matching/score.js';

// F4.5 on this run's throwaway database (vitest.config.db.ts), with a fake scorer instead of Claude.

describe('auto-apply (database)', () => {
  let db: PrismaClient;
  let userId: string;
  let searchId: string;
  let n = 0;

  const fixed = (score: number): Scorer => async () => ({ score, must_haves_met: [], deal_breakers_hit: [], one_line_reason: `fits, ${score}` });
  const listing = async (portal: string, fingerprint: string | null = null) =>
    (
      await db.listing.create({
        data: { portal, externalId: `auto-${++n}`, url: `https://example.org/${n}`, title: `Wohnung ${n}`, city: 'Freiburg', fingerprint },
      })
    ).id;
  const decision = async (listingId: string) =>
    (await db.listingMatch.findUniqueOrThrow({ where: { searchId_listingId: { searchId, listingId } } })).decision;
  const application = (listingId: string) => db.application.findUnique({ where: { userId_listingId: { userId, listingId } } });

  beforeAll(async () => {
    db = createPrismaClient();
    // Other files' searches would match these listings too.
    await db.search.updateMany({ data: { active: false } });
    userId = (await db.user.create({ data: { email: 'auto@example.com', passwordHash: '!test-only' } })).id;
    const profile = await db.applicantProfile.create({ data: { userId, displayName: 'Tijana Test', occupation: 'Entwicklerin' } });
    await db.document.createMany({
      data: [
        { profileId: profile.id, kind: 'schufa', filename: 's.pdf', mime: 'application/pdf', sizeBytes: 1, storageKey: 'k1', sha256: 'a' },
        { profileId: profile.id, kind: 'other', filename: 'o.pdf', mime: 'application/pdf', sizeBytes: 1, storageKey: 'k2', sha256: 'b' },
      ],
    });
    await db.portalAccount.create({ data: { userId, portal: 'wggesucht', sessionStateEnc: Buffer.from('encrypted'), status: 'ok' } });
    searchId = (
      await db.search.create({
        data: { userId, name: 'Auto', portals: ['wggesucht', 'kleinanzeigen'], minScore: 70, autoApply: true },
      })
    ).id;
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it('queues an application (mode auto, template message, documents except "other") for a good WG-Gesucht flat', async () => {
    const id = await listing('wggesucht', 'fp-1');
    await matchListing(db, id, undefined, fixed(85));
    expect(await decision(id)).toBe('auto_apply');
    const app = await application(id);
    expect(app).toMatchObject({ mode: 'auto', status: 'queued' });
    expect(app?.queuedAt).toBeInstanceOf(Date);
    expect(app?.message).toContain('Mein Name ist Tijana Test.');
    expect(app?.message).toContain('SCHUFA-Auskunft');
    expect(app?.documentIds).toHaveLength(1);
  });

  it('only notifies below the minimum score, on a hand-send portal, or without a score', async () => {
    const low = await listing('wggesucht');
    await matchListing(db, low, undefined, fixed(69));
    expect(await decision(low)).toBe('skip');
    expect(await application(low)).toBeNull();

    const kleinanzeigen = await listing('kleinanzeigen');
    await matchListing(db, kleinanzeigen, undefined, fixed(95));
    expect(await decision(kleinanzeigen)).toBe('notify');
    expect(await application(kleinanzeigen)).toBeNull();

    const unscored = await listing('wggesucht');
    await matchListing(db, unscored, undefined, null);
    expect(await decision(unscored)).toBe('notify');
    expect(await application(unscored)).toBeNull();
  });

  it('never applies twice to the same flat seen on another listing (fingerprint)', async () => {
    const again = await listing('wggesucht', 'fp-1');
    await matchListing(db, again, undefined, fixed(90));
    expect(await decision(again)).toBe('notify');
    expect(await application(again)).toBeNull();
  });

  it('does not send when the WG-Gesucht login is missing', async () => {
    await db.portalAccount.update({ where: { userId_portal: { userId, portal: 'wggesucht' } }, data: { sessionStateEnc: null } });
    const id = await listing('wggesucht');
    await matchListing(db, id, undefined, fixed(90));
    expect(await decision(id)).toBe('notify');
    expect(await application(id)).toBeNull();
  });
});
