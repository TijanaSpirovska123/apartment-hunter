import type { PrismaClient } from '@apartment-hunter/db';
import type { PgBoss } from 'pg-boss';
import { ensureMatchQueue, MATCH_QUEUE, type MatchJobData } from '../ingest/ingest.js';
import { hardFilter, type FilterListing, type FilterSearch } from './hard-filter.js';

const num = (v: { toString(): string } | null) => (v == null ? null : Number(v.toString()));

export interface MatchOutcome {
  /** Searches the listing passed: their match rows wait for scoring (F3.2) with `decision` null. */
  passed: string[];
  /** Searches it failed: stored with `decision = 'skip'` and the reasons, never notified. */
  skipped: string[];
}

/**
 * F3.1: checks one new listing against every active search (of every user) that watches its portal, not
 * only the search whose crawl found it. Each search gets one `listing_matches` row; a retried job finds
 * them already there and changes nothing.
 */
export async function matchListing(
  db: PrismaClient,
  listingId: string,
  log: (m: string) => void = () => undefined,
): Promise<MatchOutcome> {
  const listing = await db.listing.findUnique({ where: { id: listingId } });
  if (!listing) return { passed: [], skipped: [] }; // removed by the cleanup meanwhile

  const searches = await db.search.findMany({ where: { active: true, portals: { has: listing.portal } } });
  const filterListing: FilterListing = {
    zip: listing.zip,
    city: listing.city,
    address: listing.address,
    rooms: num(listing.rooms),
    m2: num(listing.m2),
    coldRentEur: num(listing.coldRentEur),
    warmRentEur: num(listing.warmRentEur),
    exclusion: listing.exclusion,
  };

  const outcome: MatchOutcome = { passed: [], skipped: [] };
  const rows = searches.map((s) => {
    const filterSearch: FilterSearch = {
      minRooms: num(s.minRooms),
      maxRooms: num(s.maxRooms),
      minM2: s.minM2,
      maxM2: s.maxM2,
      minRentEur: s.minRentEur,
      maxRentEur: s.maxRentEur,
      areaZips: s.areaZips,
      areaPlaces: s.areaPlaces,
    };
    const reasons = hardFilter(filterListing, filterSearch);
    (reasons.length === 0 ? outcome.passed : outcome.skipped).push(s.id);
    const title = listing.title.length > 60 ? `${listing.title.slice(0, 57)}…` : listing.title;
    log(
      `[match] ${listing.portal} "${title}" → search "${s.name}": ` +
        (reasons.length === 0 ? 'passes the hard filter' : `skipped (${reasons.join('; ')})`),
    );
    return {
      searchId: s.id,
      listingId,
      decision: reasons.length === 0 ? null : 'skip',
      reasons: { hardFilter: reasons },
    };
  });

  if (rows.length > 0) await db.listingMatch.createMany({ data: rows, skipDuplicates: true });
  return outcome;
}

/** Works the `match` queue that the ingest (F2.2) fills, one listing at a time. */
export async function startMatcher(boss: PgBoss, db: PrismaClient, log: (m: string) => void = console.log) {
  await ensureMatchQueue(boss);
  await boss.work<MatchJobData>(MATCH_QUEUE, { batchSize: 1, localConcurrency: 1 }, async ([job]) =>
    job ? matchListing(db, job.data.listingId, log) : undefined,
  );
}
