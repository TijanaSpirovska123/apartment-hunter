import type { PrismaClient } from '@apartment-hunter/db';
import { locateListing } from '@apartment-hunter/shared/geo';
import type { PgBoss } from 'pg-boss';
import { autoApply } from '../apply/auto-apply.js';
import { ensureMatchQueue, MATCH_QUEUE, type MatchJobData } from '../ingest/ingest.js';
import { notifyMatch } from '../notify/owner.js';
import { hardFilter, type FilterListing, type FilterSearch } from './hard-filter.js';
import { createClaudeScorer, SCORE_MODEL, scoreWithFallback, type Scorer, type ScoreListing, type ScoreSearch } from './score.js';

const num = (v: { toString(): string } | null) => (v == null ? null : Number(v.toString()));

/** Matches still waiting for a score are scored later (e.g. once an API key is set) only while this fresh. */
export const PENDING_SCORE_HOURS = 24;

export interface MatchOutcome {
  /** Searches the listing passed the hard filter for. */
  passed: string[];
  /** Searches it failed: stored with `decision = 'skip'` and the reasons, never notified. */
  skipped: string[];
  /** Of the passed ones: scored at or above the search's `min_score` → `decision = 'notify'`. */
  notify: string[];
}

type ListingRow = NonNullable<Awaited<ReturnType<PrismaClient['listing']['findUnique']>>>;
type SearchRow = Awaited<ReturnType<PrismaClient['search']['findMany']>>[number];

const shortTitle = (title: string) => (title.length > 60 ? `${title.slice(0, 57)}…` : title);

function toScoreListing(l: ListingRow): ScoreListing {
  return {
    title: l.title,
    portal: l.portal,
    address: l.address,
    zip: l.zip,
    city: l.city,
    rooms: num(l.rooms),
    m2: num(l.m2),
    coldRentEur: num(l.coldRentEur),
    warmRentEur: num(l.warmRentEur),
    depositEur: num(l.depositEur),
    availableFrom: l.availableFrom,
    landlordType: l.landlordType,
    description: l.description,
  };
}

function toScoreSearch(s: SearchRow): ScoreSearch {
  return {
    name: s.name,
    description: s.description,
    minRooms: num(s.minRooms),
    maxRooms: num(s.maxRooms),
    minM2: s.minM2,
    maxM2: s.maxM2,
    minRentEur: s.minRentEur,
    maxRentEur: s.maxRentEur,
    areaPlaces: s.areaPlaces,
  };
}

/** Stored as the reason when no AI scored the match (owner's decision, 2026-11-19: AI scoring is optional). */
export const UNSCORED_REASON = 'Passed your search filters (AI scoring is off).';

/**
 * F3.2: decides one match that passed the hard filter. With a scorer: `notify` when Claude's score reaches
 * the search's `min_score`, otherwise `skip`. Without one (no `ANTHROPIC_API_KEY`): `notify`, score left
 * empty. Only a match still undecided is changed, so a retried job or the pending sweep never decides twice.
 */
async function scoreMatch(
  db: PrismaClient,
  scorer: Scorer | null,
  listing: ListingRow,
  search: SearchRow,
  log: (m: string) => void,
): Promise<boolean> {
  if (!scorer) {
    await db.listingMatch.updateMany({
      where: { searchId: search.id, listingId: listing.id, decision: null },
      data: { decision: 'notify', reasons: { hardFilter: [], reason: UNSCORED_REASON, scored: false } },
    });
    log(`[score] ${listing.portal} "${shortTitle(listing.title)}" → search "${search.name}": NOTIFY (AI scoring off)`);
    if (search.autoApply) log(`[auto-apply] "${search.name}": not sent automatically: no AI score (auto-apply needs ANTHROPIC_API_KEY)`);
    await toBell(db, listing, search);
    return true;
  }
  const result = await scoreWithFallback(scorer, toScoreListing(listing), toScoreSearch(search), log);
  const notify = result.score >= search.minScore;
  await db.listingMatch.updateMany({
    where: { searchId: search.id, listingId: listing.id, decision: null },
    data: {
      score: result.score,
      decision: notify ? 'notify' : 'skip',
      reasons: {
        hardFilter: [],
        mustHavesMet: result.must_haves_met,
        dealBreakersHit: result.deal_breakers_hit,
        reason: result.one_line_reason,
        fallback: result.fallback,
        scored: true,
      },
    },
  });
  log(
    `[score] ${listing.portal} "${shortTitle(listing.title)}" → search "${search.name}": ${result.score}/100 ` +
      `(min ${search.minScore}) → ${notify ? 'NOTIFY' : 'skip'}: ${result.one_line_reason}`,
  );
  if (notify) {
    // F4.5: send without asking when the search's auto-apply policy allows it.
    const auto = await autoApply(db, listing, search, { score: result.score, fallback: result.fallback });
    if ('applicationId' in auto) {
      await db.listingMatch.updateMany({
        where: { searchId: search.id, listingId: listing.id, decision: 'notify' },
        data: { decision: 'auto_apply' },
      });
      log(`[auto-apply] ${listing.portal} "${shortTitle(listing.title)}" → search "${search.name}": queued to send`);
    } else if (search.autoApply) {
      log(`[auto-apply] ${listing.portal} "${shortTitle(listing.title)}" → search "${search.name}": not sent automatically: ${auto.skipped}`);
    }
    await toBell(db, listing, search);
  }
  return notify;
}

/** F3.3: the unread bell entry for a match just decided `notify` (once per user and flat). */
async function toBell(db: PrismaClient, listing: ListingRow, search: SearchRow): Promise<void> {
  const match = await db.listingMatch.findUnique({
    where: { searchId_listingId: { searchId: search.id, listingId: listing.id } },
    select: { id: true },
  });
  if (match) await notifyMatch(db, match.id);
}

/**
 * F3.3: bell entries for `notify` matches of the last `PENDING_SCORE_HOURS` that have none (the worker
 * stopped between deciding and notifying). Returns how many it created.
 */
export async function notifyMissing(db: PrismaClient, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - PENDING_SCORE_HOURS * 3_600_000);
  const missing = await db.listingMatch.findMany({
    where: { decision: { in: ['notify', 'auto_apply'] }, createdAt: { gte: since }, notification: { is: null } },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  let created = 0;
  for (const m of missing) if (await notifyMatch(db, m.id)) created++;
  return created;
}

/**
 * F3.1 + F3.2: checks one new listing against every active search (of every user) that watches its portal,
 * not only the search whose crawl found it, then scores the matches that pass. Each search gets one
 * `listing_matches` row; a retried job finds them there and changes nothing. Without a scorer (no API key)
 * every passed match is notified unscored.
 */
export async function matchListing(
  db: PrismaClient,
  listingId: string,
  log: (m: string) => void = () => undefined,
  scorer: Scorer | null = null,
): Promise<MatchOutcome> {
  const outcome: MatchOutcome = { passed: [], skipped: [], notify: [] };
  const listing = await db.listing.findUnique({ where: { id: listingId } });
  if (!listing) return outcome; // removed by the cleanup meanwhile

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
    location: locateListing({ lat: num(listing.lat), lng: num(listing.lng), zip: listing.zip, city: listing.city, address: listing.address }),
  };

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
      centre: s.centerLat !== null && s.centerLng !== null ? { lat: s.centerLat, lng: s.centerLng } : null,
      radiusKm: s.radiusKm,
    };
    const reasons = hardFilter(filterListing, filterSearch);
    (reasons.length === 0 ? outcome.passed : outcome.skipped).push(s.id);
    log(
      `[match] ${listing.portal} "${shortTitle(listing.title)}" → search "${s.name}": ` +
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

  for (const search of searches.filter((s) => outcome.passed.includes(s.id))) {
    // Skips a match a previous attempt of this job already decided.
    const pending = await db.listingMatch.count({ where: { searchId: search.id, listingId, decision: null } });
    if (pending > 0 && (await scoreMatch(db, scorer, listing, search, log))) outcome.notify.push(search.id);
  }
  return outcome;
}

/**
 * Decides matches that passed the hard filter but were left undecided (the worker stopped mid-job).
 * Only matches from the last `PENDING_SCORE_HOURS`: older flats are not worth a notification any more.
 * Returns how many it decided.
 */
export async function scorePending(
  db: PrismaClient,
  scorer: Scorer | null,
  log: (m: string) => void = () => undefined,
  now = new Date(),
): Promise<number> {
  const since = new Date(now.getTime() - PENDING_SCORE_HOURS * 3_600_000);
  const pending = await db.listingMatch.findMany({
    where: { decision: null, createdAt: { gte: since }, search: { active: true } },
    include: { listing: true, search: true },
    orderBy: { createdAt: 'asc' },
  });
  for (const m of pending) await scoreMatch(db, scorer, m.listing, m.search, log);
  return pending.length;
}

/** Works the `match` queue that the ingest (F2.2) fills, one listing at a time. */
export async function startMatcher(
  boss: PgBoss,
  db: PrismaClient,
  log: (m: string) => void = console.log,
  scorer: Scorer | null = createClaudeScorer(),
) {
  await ensureMatchQueue(boss);
  log(
    scorer
      ? `[score] AI scoring on (${SCORE_MODEL}): flats that pass the hard filter are notified when they reach the search's min score`
      : '[score] AI scoring off (no ANTHROPIC_API_KEY): every flat that passes the hard filter is notified',
  );
  const decided = await scorePending(db, scorer, log);
  if (decided > 0) log(`[score] decided ${decided} match(es) left undecided`);
  const belled = await notifyMissing(db);
  if (belled > 0) log(`[notify] added ${belled} missing bell notification(s)`);
  await boss.work<MatchJobData>(MATCH_QUEUE, { batchSize: 1, localConcurrency: 1 }, async ([job]) =>
    job ? matchListing(db, job.data.listingId, log, scorer) : undefined,
  );
}
