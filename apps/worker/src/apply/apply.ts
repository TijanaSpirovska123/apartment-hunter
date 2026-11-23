import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { decryptFile, encryptFile, loadEncryptionKey, uploadsDir, type PrismaClient } from '@apartment-hunter/db';
import {
  APPLYING_PAUSED_KEY,
  isPortalBlockedError,
  MAX_SENDS_PER_HOUR,
  PORTALS,
  type ApplyResult,
  type NormalizedListing,
  type Portal,
  type PortalConnector,
} from '@apartment-hunter/shared';
import type { PgBoss } from 'pg-boss';
import { markAlerted, pausedPortals, recordBlock } from '../blocks/blocks.js';
import { createConnector } from '../connectors/index.js';
import { DbOwnerNotifier, type OwnerNotifier } from '../notify/owner.js';

export const APPLY_TICK_QUEUE = 'apply-tick';
export const applyQueue = (portal: Portal) => `apply-${portal}`;
/** A send still `sending` after this long: the worker stopped mid-send. Never re-sent blindly. */
export const STALE_SENDING_MINUTES = 15;

export interface ApplyJobData {
  applicationId: string;
}

export interface Claimed {
  applicationId: string;
  portal: Portal;
}

const HOUR = 3_600_000;
const shortTitle = (title: string) => (title.length > 60 ? `${title.slice(0, 57)}…` : title);

/** The kill switch (F4.2): `settings.applying_paused = true` stops every send. */
export async function applyingPaused(db: PrismaClient): Promise<boolean> {
  const row = await db.setting.findUnique({ where: { key: APPLYING_PAUSED_KEY } });
  return row?.value === true;
}

/**
 * F4.2, every minute: picks the queued applications to send now and marks them `sending`.
 * - Nothing while the kill switch is on.
 * - At most one at a time per portal (one already `sending` blocks its portal), none on a paused portal.
 * - At most `MAX_SENDS_PER_HOUR` started per user in the last hour, oldest queued first.
 * - A send left `sending` by a stopped worker becomes `needs_user`: it may or may not have arrived, so
 *   it is never repeated without the owner looking first.
 */
export async function claimDue(
  db: PrismaClient,
  now = new Date(),
  log: (m: string) => void = () => undefined,
): Promise<Claimed[]> {
  const stale = await db.application.findMany({
    where: { status: 'sending', startedAt: { lt: new Date(now.getTime() - STALE_SENDING_MINUTES * 60_000) } },
    include: { listing: { select: { title: true, portal: true } } },
  });
  for (const a of stale) {
    const error = 'The worker stopped while sending. Check on the portal whether it arrived before sending again.';
    const { count } = await db.application.updateMany({ where: { id: a.id, status: 'sending' }, data: { status: 'needs_user', error } });
    if (count > 0) await notifyResult(db, a.userId, a.listing, 'needs_user', error);
  }

  if (await applyingPaused(db)) return [];

  const paused = await pausedPortals(db, now);
  const busy = new Set(
    (await db.application.findMany({ where: { status: 'sending' }, select: { listing: { select: { portal: true } } } })).map(
      (a) => a.listing.portal,
    ),
  );
  const queued = await db.application.findMany({
    where: { status: 'queued' },
    orderBy: [{ queuedAt: 'asc' }, { createdAt: 'asc' }],
    include: { listing: { select: { portal: true, title: true } } },
  });

  const usedThisHour = new Map<string, number>();
  const claimed: Claimed[] = [];
  for (const a of queued) {
    const portal = a.listing.portal as Portal;
    if (busy.has(portal) || paused.has(portal)) continue;
    if (!usedThisHour.has(a.userId)) {
      usedThisHour.set(
        a.userId,
        await db.application.count({ where: { userId: a.userId, startedAt: { gte: new Date(now.getTime() - HOUR) } } }),
      );
    }
    if (usedThisHour.get(a.userId)! >= MAX_SENDS_PER_HOUR) continue;

    const { count } = await db.application.updateMany({
      where: { id: a.id, status: 'queued' },
      data: { status: 'sending', startedAt: now, error: null },
    });
    if (count === 0) continue; // cancelled meanwhile
    busy.add(portal);
    usedThisHour.set(a.userId, usedThisHour.get(a.userId)! + 1);
    claimed.push({ applicationId: a.id, portal });
    log(`[apply] ${portal} "${shortTitle(a.listing.title)}": sending`);
  }
  return claimed;
}

export interface SendDeps {
  db: PrismaClient;
  connectorFor: (portal: Portal) => PortalConnector;
  notifier: OwnerNotifier;
  /** APP_ENCRYPTION_KEY; read lazily so a missing key fails the send, not the worker start. */
  key: () => Buffer;
  log: (m: string) => void;
  now: () => Date;
}

/**
 * F4.2: sends one claimed application with its portal's form script (`connector.apply`, one per portal:
 * F4.3 WG-Gesucht, F4.4 ImmoScout24). Records the final message, the documents used, an encrypted
 * screenshot and the outcome, and puts it in the bell. A captcha / block page / login wall / unknown
 * form ends as `needs_user`; nothing is retried automatically.
 */
export async function sendApplication(deps: SendDeps, applicationId: string): Promise<ApplyResult['status'] | null> {
  const { db, log } = deps;
  const app = await db.application.findUnique({ where: { id: applicationId }, include: { listing: true } });
  if (!app || app.status !== 'sending') return null; // cancelled, or already handled by a retried job
  const portal = app.listing.portal as Portal;
  const title = shortTitle(app.listing.title);

  const finish = async (result: ApplyResult) => {
    const screenshotKey = result.screenshot ? await storeScreenshot(result.screenshot, deps.key()) : null;
    await db.application.update({
      where: { id: app.id },
      data: {
        status: result.status,
        error: result.status === 'sent' ? null : (result.error ?? 'Unknown error'),
        sentAt: result.status === 'sent' ? deps.now() : null,
        ...(screenshotKey ? { screenshotKey } : {}),
      },
    });
    const account = { userId_portal: { userId: app.userId, portal } };
    if (result.sessionExpired) {
      // The portal showed its login page: the owner logs in again with `pnpm portal-login`.
      await db.portalAccount.update({ where: account, data: { status: 'needs_login', sessionStateEnc: null } });
    } else if (result.sessionState) {
      // Keep the refreshed tokens, so the login lasts as long as the portal allows.
      const state = encryptFile(Buffer.from(JSON.stringify(result.sessionState)), deps.key());
      await db.portalAccount.update({ where: account, data: { sessionStateEnc: new Uint8Array(state), status: 'ok', lastOkAt: deps.now() } });
    }
    await notifyResult(db, app.userId, app.listing, result.status, result.error);
    log(`[apply] ${portal} "${title}": ${result.status}${result.error ? ` (${result.error})` : ''}`);
    return result.status;
  };

  const connector = deps.connectorFor(portal);
  if (!connector.apply) {
    return finish({ status: 'needs_user', error: `Sending on ${portal} is not supported yet. Open the listing and send it by hand.` });
  }
  const account = await db.portalAccount.findUnique({ where: { userId_portal: { userId: app.userId, portal } } });
  if (!account?.sessionStateEnc) {
    return finish({ status: 'needs_user', error: `Not logged in on ${portal}. Run "pnpm portal-login ${portal}" and send again.` });
  }

  try {
    const key = deps.key();
    const decrypt = (bytes: Uint8Array) => decryptFile(Buffer.from(bytes), key);
    const documents = await db.document.findMany({
      where: { id: { in: app.documentIds }, profile: { userId: app.userId } },
    });
    const result = await connector.apply(toNormalized(app.listing), {
      account: {
        username: account.username ?? '',
        ...(account.passwordEnc ? { password: decrypt(account.passwordEnc).toString('utf8') } : {}),
        sessionState: JSON.parse(decrypt(account.sessionStateEnc).toString('utf8')) as unknown,
      },
      message: app.message ?? '',
      documents: await Promise.all(
        documents.map(async (d) => ({
          filename: d.filename,
          mime: d.mime,
          data: new Uint8Array(decryptFile(await readFile(resolve(uploadsDir(), d.storageKey)), key)),
        })),
      ),
    });
    return finish(result);
  } catch (error) {
    if (isPortalBlockedError(error)) {
      // Same rules as a blocked crawl (F2.4): pause the portal, one alert per episode, never bypass.
      const { alert } = await recordBlock(db, portal, error.reason);
      if (alert) {
        await deps.notifier.alert({
          kind: 'portal_blocked',
          portal,
          title: `${portal} blocked us`,
          body: `${portal} showed a captcha or block page while sending an application (${error.reason}). The portal is paused for 30 min.`,
        });
        await markAlerted(db, portal);
      }
      return finish({ status: 'needs_user', error: `${portal} showed a captcha or login wall (${error.reason}). Send it by hand.` });
    }
    return finish({ status: 'failed', error: error instanceof Error ? error.message : String(error) });
  }
}

const RESULT_TEXT: Record<ApplyResult['status'], { kind: string; title: string }> = {
  sent: { kind: 'application_sent', title: 'Application sent' },
  needs_user: { kind: 'application_needs_user', title: 'Application needs you' },
  failed: { kind: 'application_failed', title: 'Application failed' },
};

async function notifyResult(
  db: PrismaClient,
  userId: string,
  listing: { title: string; portal: string },
  status: ApplyResult['status'],
  error?: string | null,
): Promise<void> {
  const { kind, title } = RESULT_TEXT[status];
  const body = status === 'sent' ? `Sent on ${listing.portal}: ${listing.title}` : `${listing.title}: ${error ?? 'unknown error'}`;
  await db.notification.create({ data: { userId, kind, title: `${title}: ${shortTitle(listing.title)}`, body } });
}

async function storeScreenshot(png: Uint8Array, key: Buffer): Promise<string> {
  const storageKey = `screenshots/${randomUUID()}.bin`;
  const file = resolve(uploadsDir(), storageKey);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, encryptFile(Buffer.from(png), key), { mode: 0o600 });
  return storageKey;
}

const num = (v: { toString(): string } | null) => (v == null ? null : Number(v.toString()));

type ListingRow = NonNullable<Awaited<ReturnType<PrismaClient['listing']['findUnique']>>>;

function toNormalized(l: ListingRow): NormalizedListing {
  return {
    portal: l.portal as Portal,
    externalId: l.externalId,
    url: l.url,
    title: l.title,
    address: l.address,
    zip: l.zip,
    city: l.city,
    rooms: num(l.rooms),
    m2: num(l.m2),
    coldRentEur: num(l.coldRentEur),
    warmRentEur: num(l.warmRentEur),
    landlordType: l.landlordType as NormalizedListing['landlordType'],
    raw: l.raw,
  };
}

/**
 * F4.2: `apply-tick` every minute claims what may be sent now; each portal has its own `apply-<portal>`
 * queue with one worker and concurrency 1. No retries: a failed send waits for the owner.
 */
export async function startApplier(
  boss: PgBoss,
  db: PrismaClient,
  log: (m: string) => void = console.log,
  connectorFor: (portal: Portal) => PortalConnector = (p) => createConnector(p),
) {
  const notifier = new DbOwnerNotifier(db);
  const deps: SendDeps = { db, connectorFor, notifier, key: () => loadEncryptionKey(), log, now: () => new Date() };

  const ensure = async (name: string, options: Parameters<PgBoss['createQueue']>[1]) => {
    if (!(await boss.getQueue(name))) await boss.createQueue(name, options);
  };
  for (const portal of PORTALS) {
    await ensure(applyQueue(portal), { policy: 'standard', retryLimit: 0, expireInSeconds: 600, deleteAfterSeconds: 7 * 86_400 });
    await boss.work<ApplyJobData>(applyQueue(portal), { batchSize: 1, localConcurrency: 1 }, async ([job]) =>
      job ? sendApplication(deps, job.data.applicationId) : undefined,
    );
  }
  await ensure(APPLY_TICK_QUEUE, { policy: 'stately', retryLimit: 0, expireInSeconds: 60, deleteAfterSeconds: 3600 });

  const tick = async () => {
    for (const c of await claimDue(db, new Date(), log)) {
      await boss.send(applyQueue(c.portal), { applicationId: c.applicationId } satisfies ApplyJobData);
    }
  };
  await boss.work(APPLY_TICK_QUEUE, { batchSize: 1, localConcurrency: 1 }, tick);
  await boss.schedule(APPLY_TICK_QUEUE, '* * * * *');
  await tick();
  log(`[apply] started${(await applyingPaused(db)) ? ' (sending is PAUSED by the kill switch)' : ''}`);
}
