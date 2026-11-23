import type { PrismaClient } from '@apartment-hunter/db';

/** How long a portal is left alone after a captcha or block page (F2.4). */
export const PAUSE_MINUTES = 30;

export interface BlockResult {
  pausedUntil: Date;
  /** True for the first block of an episode: the owner gets exactly one alert per episode. */
  alert: boolean;
}

/**
 * F2.4: a crawl hit a captcha or block page. Pauses the portal for `PAUSE_MINUTES`, marks every saved
 * account on that portal `blocked`, and says whether to alert the owner: only when the portal was not
 * already in a block episode (a block while paused, or right after the pause, just extends it).
 * Never retries or tries to get around the block.
 */
export async function recordBlock(db: PrismaClient, portal: string, reason: string, now = new Date()): Promise<BlockResult> {
  const pausedUntil = new Date(now.getTime() + PAUSE_MINUTES * 60_000);
  return db.$transaction(async (tx) => {
    const existing = await tx.portalPause.findUnique({ where: { portal } });
    await tx.portalPause.upsert({
      where: { portal },
      create: { portal, pausedUntil, reason, blockedAt: now },
      update: { pausedUntil, reason },
    });
    await tx.portalAccount.updateMany({ where: { portal }, data: { status: 'blocked' } });
    return { pausedUntil, alert: existing === null || existing.alertedAt === null };
  });
}

export async function markAlerted(db: PrismaClient, portal: string, now = new Date()): Promise<void> {
  await db.portalPause.updateMany({ where: { portal }, data: { alertedAt: now } });
}

/**
 * A successful crawl (`ok` or `empty`) ends a block episode: the pause row goes, and accounts marked
 * `blocked` go back to `ok` when a login session is saved, otherwise `needs_login`. Returns null when the
 * portal was not blocked, else whether the owner had been alerted about the block (then they get a
 * "works again" alert too).
 */
export async function recordSuccess(db: PrismaClient, portal: string): Promise<{ alerted: boolean } | null> {
  const pause = await db.portalPause.findUnique({ where: { portal } });
  if (!pause) return null;
  const { count } = await db.portalPause.deleteMany({ where: { portal } });
  if (count === 0) return null; // lifted by a parallel crawl meanwhile
  await db.portalAccount.updateMany({
    where: { portal, status: 'blocked', sessionStateEnc: { not: null } },
    data: { status: 'ok' },
  });
  await db.portalAccount.updateMany({ where: { portal, status: 'blocked' }, data: { status: 'needs_login' } });
  return { alerted: pause.alertedAt !== null };
}

/** Portals paused right now, with the end of their pause. */
export async function pausedPortals(db: PrismaClient, now = new Date()): Promise<Map<string, Date>> {
  const rows = await db.portalPause.findMany({ where: { pausedUntil: { gt: now } } });
  return new Map(rows.map((r) => [r.portal, r.pausedUntil]));
}
