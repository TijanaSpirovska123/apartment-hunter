import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createPrismaClient, decryptFile, encryptFile, type PrismaClient } from '@apartment-hunter/db';
import {
  APPLYING_PAUSED_KEY,
  MAX_SENDS_PER_HOUR,
  PortalBlockedError,
  type ApplicationRequest,
  type ApplyResult,
  type NormalizedListing,
  type Portal,
  type PortalConnector,
} from '@apartment-hunter/shared';
import { claimDue, sendApplication, STALE_SENDING_MINUTES, type SendDeps } from '../src/apply/apply.js';
import { LogOwnerNotifier } from '../src/notify/owner.js';

// F4.2 on this run's throwaway database (vitest.config.db.ts), with a fake portal form instead of a browser.

const KEY = randomBytes(32);
const NOW = new Date('2026-11-23T12:00:00Z');
const minutes = (m: number) => new Date(NOW.getTime() + m * 60_000);

describe('applier (database)', () => {
  let db: PrismaClient;
  let userId: string;
  let uploads: string;
  let n = 0;
  let calls: { listing: NormalizedListing; request: ApplicationRequest }[];
  let answer: () => Promise<ApplyResult>;

  const fake = (portal: Portal, withApply = true): PortalConnector => ({
    portal,
    autoApplySupported: false,
    search: async () => [],
    ...(withApply
      ? {
          apply: async (listing: NormalizedListing, request: ApplicationRequest) => {
            calls.push({ listing, request });
            return answer();
          },
        }
      : {}),
  });
  const deps = (withApply = true): SendDeps => ({
    db,
    connectorFor: (p) => fake(p, withApply),
    notifier: new LogOwnerNotifier(() => undefined),
    key: () => KEY,
    log: () => undefined,
    now: () => NOW,
  });

  /** A queued application on `portal` (oldest first by queuedAt). */
  const queued = async (portal: Portal, queuedAt = NOW, data: object = {}) => {
    const listing = await db.listing.create({
      data: { portal, externalId: `apply-${++n}`, url: `https://example.org/${n}`, title: `Wohnung ${n}` },
    });
    return (
      await db.application.create({
        data: { userId, listingId: listing.id, mode: 'one_tap', status: 'queued', message: `Hallo ${n}`, queuedAt, ...data },
      })
    ).id;
  };
  const status = async (id: string) => (await db.application.findUniqueOrThrow({ where: { id } })).status;
  const bell = () => db.notification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, select: { kind: true, title: true, body: true } });
  const reset = () => db.application.deleteMany({ where: { userId } });

  beforeAll(async () => {
    db = createPrismaClient();
    uploads = await mkdtemp(join(tmpdir(), 'ah-apply-'));
    process.env.UPLOADS_DIR = uploads;
    userId = (await db.user.create({ data: { email: 'apply@example.com', passwordHash: '!test-only' } })).id;
    const profile = await db.applicantProfile.create({ data: { userId } });
    await writeFile(join(uploads, 'schufa.bin'), encryptFile(Buffer.from('%PDF schufa'), KEY));
    await db.document.create({
      data: { id: '00000000-0000-4000-8000-000000000001', profileId: profile.id, kind: 'schufa', filename: 'schufa.pdf', mime: 'application/pdf', sizeBytes: 11, storageKey: 'schufa.bin', sha256: 'x' },
    });
    await db.portalAccount.create({
      data: {
        userId,
        portal: 'wggesucht',
        username: 'anna',
        passwordEnc: new Uint8Array(encryptFile(Buffer.from('secret'), KEY)),
        sessionStateEnc: new Uint8Array(encryptFile(Buffer.from(JSON.stringify({ cookies: [{ name: 'sid' }] })), KEY)),
      },
    });
  });

  beforeEach(async () => {
    calls = [];
    answer = async () => ({ status: 'sent', screenshot: new Uint8Array([137, 80, 78, 71]) });
    await reset();
    await db.notification.deleteMany({ where: { userId } });
    await db.setting.deleteMany();
    await db.portalPause.deleteMany();
  });

  afterAll(async () => {
    await rm(uploads, { recursive: true, force: true });
    await db.$disconnect();
  });

  it('claims the oldest queued application per portal, one at a time per portal', async () => {
    const first = await queued('wggesucht', minutes(-5));
    const second = await queued('wggesucht', minutes(-1));
    const other = await queued('immoscout24', minutes(-3));

    const claimed = await claimDue(db, NOW);
    expect(claimed.toSorted((a, b) => a.portal.localeCompare(b.portal))).toEqual([
      { applicationId: other, portal: 'immoscout24' },
      { applicationId: first, portal: 'wggesucht' },
    ]);
    expect(await status(first)).toBe('sending');
    expect(await status(second)).toBe('queued');
    expect(await claimDue(db, NOW)).toEqual([]); // both portals busy
  });

  it(`sends at most ${MAX_SENDS_PER_HOUR} per hour`, async () => {
    for (let i = 0; i < MAX_SENDS_PER_HOUR - 1; i++) await queued('wggesucht', minutes(-90), { status: 'sent', startedAt: minutes(-1 - i) });
    const ninth = await queued('wggesucht', minutes(-2));
    const tenth = await queued('immoscout24', minutes(-1));
    expect((await claimDue(db, NOW)).map((c) => c.applicationId)).toEqual([ninth]); // the 10th slot
    expect(await status(tenth)).toBe('queued');

    await db.application.update({ where: { id: ninth }, data: { status: 'sent' } });
    expect(await claimDue(db, minutes(29))).toEqual([]); // still 10 within the hour
    expect((await claimDue(db, minutes(60))).map((c) => c.applicationId)).toEqual([tenth]); // the first nine left the hour
  });

  it('the kill switch stops every send; a paused portal is skipped', async () => {
    const a = await queued('wggesucht');
    await db.setting.create({ data: { key: APPLYING_PAUSED_KEY, value: true } });
    expect(await claimDue(db, NOW)).toEqual([]);
    await db.setting.update({ where: { key: APPLYING_PAUSED_KEY }, data: { value: false } });

    await db.portalPause.create({ data: { portal: 'wggesucht', pausedUntil: minutes(10), reason: 'captcha', blockedAt: NOW } });
    expect(await claimDue(db, NOW)).toEqual([]);
    expect((await claimDue(db, minutes(11))).map((c) => c.applicationId)).toEqual([a]);
  });

  it('a send left "sending" by a stopped worker becomes needs_user, never re-sent', async () => {
    const id = await queued('wggesucht', minutes(-30), { status: 'sending', startedAt: minutes(-STALE_SENDING_MINUTES - 1) });
    expect(await claimDue(db, NOW)).toEqual([]);
    expect(await status(id)).toBe('needs_user');
    expect((await bell())[0]).toMatchObject({ kind: 'application_needs_user' });
  });

  it('sends with the decrypted session, password and documents; stores an encrypted screenshot; rings the bell', async () => {
    const id = await queued('wggesucht', NOW, { documentIds: ['00000000-0000-4000-8000-000000000001'] });
    await claimDue(db, NOW);
    expect(await sendApplication(deps(), id)).toBe('sent');

    expect(calls).toHaveLength(1);
    const { listing, request } = calls[0]!;
    expect(listing).toMatchObject({ portal: 'wggesucht', url: expect.stringContaining('example.org') });
    expect(request.account).toEqual({ username: 'anna', password: 'secret', sessionState: { cookies: [{ name: 'sid' }] } });
    expect(request.message).toMatch(/^Hallo/);
    expect(request.documents).toHaveLength(1);
    expect(Buffer.from(request.documents[0]!.data).toString()).toBe('%PDF schufa');

    const row = await db.application.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: 'sent', sentAt: NOW, error: null });
    const png = decryptFile(await readFile(resolve(uploads, row.screenshotKey!)), KEY);
    expect([...png]).toEqual([137, 80, 78, 71]);
    expect((await bell())[0]).toMatchObject({ kind: 'application_sent' });

    expect(await sendApplication(deps(), id)).toBeNull(); // a retried job sends nothing twice
    expect(calls).toHaveLength(1);
  });

  it('needs_user when the portal has no sender yet or no login session', async () => {
    const unsupported = await queued('wggesucht');
    await claimDue(db, NOW);
    expect(await sendApplication(deps(false), unsupported)).toBe('needs_user');
    expect((await db.application.findUniqueOrThrow({ where: { id: unsupported } })).error).toContain('not supported yet');

    const noLogin = await queued('immoscout24');
    await claimDue(db, NOW);
    expect(await sendApplication(deps(), noLogin)).toBe('needs_user');
    expect((await db.application.findUniqueOrThrow({ where: { id: noLogin } })).error).toContain('pnpm portal-login immoscout24');
    expect(calls).toHaveLength(0);
  });

  it('a captcha while sending: needs_user and the portal is paused; any other error: failed, not retried', async () => {
    answer = async () => {
      throw new PortalBlockedError('wggesucht', 'captcha page');
    };
    const blocked = await queued('wggesucht');
    await claimDue(db, NOW);
    expect(await sendApplication(deps(), blocked)).toBe('needs_user');
    expect(await db.portalPause.findUnique({ where: { portal: 'wggesucht' } })).not.toBeNull();

    await db.portalPause.deleteMany();
    answer = async () => {
      throw new Error('form field "message" not found');
    };
    const broken = await queued('wggesucht');
    await claimDue(db, NOW);
    expect(await sendApplication(deps(), broken)).toBe('failed');
    expect(await db.application.findUniqueOrThrow({ where: { id: broken } })).toMatchObject({
      status: 'failed',
      error: 'form field "message" not found',
    });
    expect((await bell()).map((b) => b.kind)).toEqual(['application_needs_user', 'application_failed']);
  });

  it('keeps the refreshed login after a send; an expired login → needs_user and the account needs a new login', async () => {
    const fresh = { cookies: [{ name: 'login_token', value: 'new' }], origins: [] };
    answer = async () => ({ status: 'sent', sessionState: fresh });
    const ok = await queued('wggesucht');
    await claimDue(db, NOW);
    expect(await sendApplication(deps(), ok)).toBe('sent');
    let account = await db.portalAccount.findUniqueOrThrow({ where: { userId_portal: { userId, portal: 'wggesucht' } } });
    expect(JSON.parse(decryptFile(Buffer.from(account.sessionStateEnc!), KEY).toString())).toEqual(fresh);
    expect(account).toMatchObject({ status: 'ok', lastOkAt: NOW });

    answer = async () => ({ status: 'needs_user', sessionExpired: true, error: 'The WG-Gesucht login has expired.' });
    const expired = await queued('wggesucht');
    await claimDue(db, NOW);
    expect(await sendApplication(deps(), expired)).toBe('needs_user');
    account = await db.portalAccount.findUniqueOrThrow({ where: { userId_portal: { userId, portal: 'wggesucht' } } });
    expect(account).toMatchObject({ status: 'needs_login', sessionStateEnc: null });
  });
});
