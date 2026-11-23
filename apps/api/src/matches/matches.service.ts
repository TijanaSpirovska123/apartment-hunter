import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service.js';

/**
 * What happened to a flat, for the owner: `new` (notified, not looked at), `seen` (notification read),
 * `opened`, `skipped`, `draft` (an application draft is saved, F4.1), `applied` (an application was queued or
 * sent; its own status is on the application), or
 * `filtered` (no search notified it: hard filter or score below the bar).
 */
export type MatchStatus = 'new' | 'seen' | 'opened' | 'skipped' | 'draft' | 'applied' | 'filtered';

export interface MatchSearchDto {
  searchId: string;
  searchName: string;
  /** notify | skip | auto_apply | null (still being decided) */
  decision: string | null;
  /** Null when AI scoring is off or the hard filter already skipped it. */
  score: number | null;
  /** The one-line reason, or the hard-filter reasons joined. */
  reason: string | null;
}

export interface MatchDto {
  listingId: string;
  title: string;
  portal: string;
  url: string;
  imageUrl: string | null;
  warmRentEur: number | null;
  coldRentEur: number | null;
  m2: number | null;
  rooms: number | null;
  zip: string | null;
  city: string | null;
  firstSeenAt: string;
  /** Highest score over the searches that notified it (null when unscored). */
  score: number | null;
  status: MatchStatus;
  /** The bell entry for this flat: Skip / Open go through it (POST /api/notifications/:id/action). */
  notificationId: string | null;
  /** One entry per search of the user that checked this flat; notifying searches first. */
  searches: MatchSearchDto[];
}

export interface MatchQuery {
  searchId?: string;
  /** Also flats no search notified (filtered out), to see why. */
  includeFiltered: boolean;
}

/** The page shows the newest flats; older ones are removed by the nightly cleanup anyway. */
export const MATCH_LIST_LIMIT = 200;

const NOTIFIED = ['notify', 'auto_apply'];
const num = (v: { toString(): string } | null) => (v == null ? null : Number(v.toString()));

interface Reasons {
  reason?: unknown;
  hardFilter?: unknown;
}

function reasonText(reasons: unknown): string | null {
  const r = (reasons ?? {}) as Reasons;
  if (typeof r.reason === 'string') return r.reason;
  if (Array.isArray(r.hardFilter) && r.hardFilter.length > 0) return r.hardFilter.join('; ');
  return null;
}

/** F3.5: every flat the user's searches checked, one row per flat. Scoped to the signed-in user. */
@Injectable()
export class MatchesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, query: MatchQuery): Promise<MatchDto[]> {
    const db = this.prisma.db;
    if (query.searchId) {
      const search = await db.search.findFirst({ where: { id: query.searchId, userId }, select: { id: true } });
      if (!search) throw new NotFoundException('Search not found');
    }

    // The newest flats with at least one (notified) match for the user's searches.
    const listings = await db.listing.findMany({
      where: {
        matches: {
          some: {
            search: { userId },
            ...(query.searchId ? { searchId: query.searchId } : {}),
            ...(query.includeFiltered ? {} : { decision: { in: NOTIFIED } }),
          },
        },
      },
      orderBy: [{ firstSeenAt: 'desc' }, { id: 'desc' }],
      take: MATCH_LIST_LIMIT,
      include: {
        matches: {
          where: { search: { userId } },
          select: {
            searchId: true,
            decision: true,
            score: true,
            reasons: true,
            search: { select: { name: true } },
            notification: { select: { id: true, readAt: true, action: true } },
          },
        },
      },
    });
    const ids = listings.map((l) => l.id);
    const applications = new Map(
      (await db.application.findMany({ where: { userId, listingId: { in: ids } }, select: { listingId: true, status: true } })).map(
        (a) => [a.listingId, a.status],
      ),
    );

    return listings.map((l) => {
      const notified = l.matches.filter((m) => m.decision !== null && NOTIFIED.includes(m.decision));
      const note = l.matches.find((m) => m.notification)?.notification ?? null;
      const scores = notified.map((m) => m.score).filter((s): s is number => s !== null);
      const searches = l.matches
        .map((m) => ({
          searchId: m.searchId,
          searchName: m.search.name,
          decision: m.decision,
          score: m.score,
          reason: reasonText(m.reasons),
        }))
        .sort((a, b) => rank(a.decision) - rank(b.decision) || a.searchName.localeCompare(b.searchName));
      return {
        listingId: l.id,
        title: l.title,
        portal: l.portal,
        url: l.url,
        imageUrl: l.imageUrls[0] ?? null,
        warmRentEur: num(l.warmRentEur),
        coldRentEur: num(l.coldRentEur),
        m2: num(l.m2),
        rooms: num(l.rooms),
        zip: l.zip,
        city: l.city,
        firstSeenAt: l.firstSeenAt.toISOString(),
        score: scores.length > 0 ? Math.max(...scores) : null,
        status: status(notified.length > 0, applications.get(l.id) ?? null, note),
        notificationId: note?.id ?? null,
        searches,
      };
    });
  }
}

const rank = (decision: string | null) => (decision !== null && NOTIFIED.includes(decision) ? 0 : decision === null ? 1 : 2);

function status(
  notified: boolean,
  application: string | null,
  note: { readAt: Date | null; action: string | null } | null,
): MatchStatus {
  if (application === 'draft') return 'draft';
  if (application !== null) return 'applied';
  if (!notified) return 'filtered';
  if (note?.action === 'skip') return 'skipped';
  if (note?.action === 'open' || note?.action === 'apply') return 'opened';
  if (note?.readAt) return 'seen';
  return 'new';
}
