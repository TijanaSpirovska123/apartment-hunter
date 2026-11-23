import type { PrismaClient } from '@apartment-hunter/db';

/** Kinds of app alerts in the bell (F3.3). Flat notifications are kind `match` (see `notifyMatch`). */
export type AlertKind = 'portal_blocked' | 'portal_ok';

export interface OwnerAlert {
  kind: AlertKind;
  /** The portal the alert is about: it goes to every user who uses that portal. */
  portal: string;
  title: string;
  body: string;
}

/** Messages to the owner about the app itself (a portal blocked us, …), as opposed to flat notifications. */
export interface OwnerNotifier {
  alert(alert: OwnerAlert): Promise<void>;
}

/** Writes alerts to the worker log only (tests, tools without a database). */
export class LogOwnerNotifier implements OwnerNotifier {
  constructor(private readonly log: (line: string) => void = console.warn) {}

  async alert(alert: OwnerAlert): Promise<void> {
    this.log(`[ALERT] ${alert.title}: ${alert.body}`);
  }
}

/**
 * F3.3: alerts become unread entries in the bell of every user with an active search on the portal or a
 * saved account for it (no e-mail, push or Telegram; owner's decision 2026-11-18). Also logged.
 */
export class DbOwnerNotifier implements OwnerNotifier {
  constructor(
    private readonly db: PrismaClient,
    private readonly log: (line: string) => void = console.warn,
  ) {}

  async alert(alert: OwnerAlert): Promise<void> {
    const users = await this.db.user.findMany({
      where: {
        OR: [
          { searches: { some: { active: true, portals: { has: alert.portal } } } },
          { portalAccounts: { some: { portal: alert.portal } } },
        ],
      },
      select: { id: true },
    });
    await this.db.notification.createMany({
      data: users.map((u) => ({ userId: u.id, kind: alert.kind, title: alert.title, body: alert.body })),
    });
    this.log(`[ALERT] ${alert.title}: ${alert.body} (in the bell of ${users.length} user(s))`);
  }
}

/**
 * F3.3: one unread bell entry for a match decided `notify`, unless the user already has one for the same
 * flat (it matched two of their searches). Idempotent: a retried job finds the entry and adds nothing.
 * Returns true when an entry was created.
 */
export async function notifyMatch(db: PrismaClient, matchId: string): Promise<boolean> {
  const match = await db.listingMatch.findUnique({
    where: { id: matchId },
    select: { listingId: true, reasons: true, search: { select: { userId: true } }, listing: { select: { title: true } } },
  });
  if (!match) return false;
  const userId = match.search.userId;
  const existing = await db.notification.count({
    where: { userId, match: { listingId: match.listingId } },
  });
  if (existing > 0) return false;
  const reason = (match.reasons as { reason?: unknown } | null)?.reason;
  const { count } = await db.notification.createMany({
    data: [{ userId, kind: 'match', title: match.listing.title, body: typeof reason === 'string' ? reason : null, matchId }],
    skipDuplicates: true,
  });
  return count > 0;
}
