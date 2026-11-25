import type { PrismaClient } from '@apartment-hunter/db';
import { canApplyOn, startingMessage, type MessageProfile, type Portal } from '@apartment-hunter/shared';
import { createConnector } from '../connectors/index.js';

// F4.5: the auto-apply policy. A match is sent without asking only when every rule holds; otherwise it is
// notified as usual and the owner applies with one tap (or by hand). Ground rules (CLAUDE.md): the search has
// `auto_apply`, the portal is `autoApplySupported`, and the score is at least `min_score`; never twice for the
// same flat, also not when the same flat (`fingerprint`) was already applied to on another portal.

/** What the policy looks at for one match. */
export interface AutoApplyInput {
  autoApply: boolean;
  portal: string;
  /** The portal's connector says it may send without a click (WG-Gesucht only). */
  autoApplySupported: boolean;
  /** A real Claude score; null when AI scoring is off. */
  score: number | null;
  /** The score is the fallback 50 after Claude failed twice, not a real judgement. */
  fallback: boolean;
  minScore: number;
  /** The user already has an application for this flat (any status). */
  alreadyApplied: boolean;
  /** The user applied to a flat with the same fingerprint (same flat on another portal). */
  fingerprintApplied: boolean;
  /** A saved portal login exists. */
  loggedIn: boolean;
  /** The applicant profile is filled in (the message is written from it). */
  hasProfile: boolean;
}

/** Why the match is not sent automatically, or null when it may be. The first failing rule wins. */
export function autoApplyBlocker(i: AutoApplyInput): string | null {
  if (!i.autoApply) return 'auto-apply is off for this search';
  if (!canApplyOn(i.portal) || !i.autoApplySupported) return `the app does not send on ${i.portal} by itself`;
  if (i.score === null) return 'no AI score (auto-apply needs ANTHROPIC_API_KEY)';
  if (i.fallback) return 'the AI score failed (fallback score), so no automatic send';
  if (i.score < i.minScore) return `score ${i.score} is below the minimum ${i.minScore}`;
  if (i.alreadyApplied) return 'already applied to this flat';
  if (i.fingerprintApplied) return 'already applied to the same flat on another portal';
  if (!i.loggedIn) return `not logged in on ${i.portal}`;
  if (!i.hasProfile) return 'the profile is empty';
  return null;
}

/** Application statuses that count as "applied" for the fingerprint rule (a draft or a failed send does not). */
export const APPLIED_STATUSES = ['queued', 'sending', 'sent', 'needs_user'];

export interface AutoApplyListing {
  id: string;
  portal: string;
  title: string;
  city: string | null;
  landlordType: string | null;
  fingerprint: string | null;
}

export interface AutoApplySearch {
  userId: string;
  autoApply: boolean;
  minScore: number;
}

/**
 * Checks the policy for a match that was just decided `notify` and, when it holds, queues the application
 * (mode `auto`, template message, the profile's documents except "other"). The apply tick sends it like a
 * one-tap send: max 10 per hour, one at a time per portal, kill switch, outcome in the bell. Returns the
 * application id, or the reason it was not queued.
 */
export async function autoApply(
  db: PrismaClient,
  listing: AutoApplyListing,
  search: AutoApplySearch,
  score: { score: number | null; fallback: boolean },
): Promise<{ applicationId: string } | { skipped: string }> {
  const userId = search.userId;
  const [existing, sameFlat, account, profile] = await Promise.all([
    db.application.findUnique({ where: { userId_listingId: { userId, listingId: listing.id } }, select: { id: true } }),
    listing.fingerprint
      ? db.application.count({
          where: { userId, status: { in: APPLIED_STATUSES }, listing: { fingerprint: listing.fingerprint, id: { not: listing.id } } },
        })
      : Promise.resolve(0),
    db.portalAccount.findUnique({ where: { userId_portal: { userId, portal: listing.portal } }, select: { sessionStateEnc: true } }),
    db.applicantProfile.findUnique({ where: { userId }, include: { members: { orderBy: { fullName: 'asc' } }, documents: true } }),
  ]);

  const blocker = autoApplyBlocker({
    autoApply: search.autoApply,
    portal: listing.portal,
    autoApplySupported: canApplyOn(listing.portal) && createConnector(listing.portal as Portal).autoApplySupported,
    score: score.score,
    fallback: score.fallback,
    minScore: search.minScore,
    alreadyApplied: existing !== null,
    fingerprintApplied: sameFlat > 0,
    loggedIn: Boolean(account?.sessionStateEnc),
    hasProfile: profile !== null,
  });
  if (blocker || !profile) return { skipped: blocker ?? 'the profile is empty' };

  const messageProfile: MessageProfile = {
    displayName: profile.displayName,
    householdSize: profile.householdSize,
    occupation: profile.occupation,
    netIncomeEur: profile.netIncomeEur,
    moveInDate: profile.moveInDate ? profile.moveInDate.toISOString().slice(0, 10) : null,
    pets: profile.pets,
    smoker: profile.smoker,
    aboutText: profile.aboutText,
    ownMessage: profile.ownMessage,
    members: profile.members.map((m) => ({ fullName: m.fullName, role: m.role })),
  };
  const documents = [...profile.documents].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const now = new Date();
  try {
    const row = await db.application.create({
      data: {
        userId,
        listingId: listing.id,
        mode: 'auto',
        status: 'queued',
        queuedAt: now,
        message: startingMessage(
          messageProfile,
          listing,
          documents.map((d) => d.kind),
        ),
        documentIds: documents.filter((d) => d.kind !== 'other').map((d) => d.id),
      },
      select: { id: true },
    });
    return { applicationId: row.id };
  } catch (error) {
    // unique(user_id, listing_id): another search of the same user queued it a moment ago.
    if ((error as { code?: string }).code === 'P2002') return { skipped: 'already applied to this flat' };
    throw error;
  }
}
