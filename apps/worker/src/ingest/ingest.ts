import { Prisma, type PrismaClient } from '@apartment-hunter/db';
import { makeFingerprint, type NormalizedListing } from '@apartment-hunter/shared';
import { fromPrisma, type PgBoss } from 'pg-boss';
import { classifyExclusion } from './exclusion.js';

/** Queue read by the matcher (F3.1). One job per listing that is new to the database. */
export const MATCH_QUEUE = 'match';

/**
 * A match job. `crawlRunId` says which crawl found the listing. Every active search watching the portal is
 * matched, not only one: since F1.6 crawls belong to portal URLs, not to searches.
 */
export interface MatchJobData {
  listingId: string;
  crawlRunId: string;
}

export interface IngestContext {
  crawlRunId: string;
  /** Baseline crawl (F2.3): store the listings, queue no match jobs, so none of them is ever notified. */
  baseline?: boolean;
}

export interface IngestResult {
  /** Distinct listings in this crawl. */
  found: number;
  /** Ids of the rows this crawl actually inserted. */
  newIds: string[];
}

/** Match jobs left unclaimed for a day are dropped: by then the flat is no longer worth a notification. */
export const MATCH_QUEUE_OPTIONS = { policy: 'standard', retryLimit: 3, retryDelay: 30, retentionSeconds: 86_400 } as const;

export async function ensureMatchQueue(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(MATCH_QUEUE))) await boss.createQueue(MATCH_QUEUE, MATCH_QUEUE_OPTIONS);
}

/** The same listing twice in one crawl (e.g. a "TOP" slot) would make the upsert touch one row twice. */
export function dedupe(listings: NormalizedListing[]): NormalizedListing[] {
  const seen = new Set<string>();
  return listings.filter((l) => {
    const key = `${l.portal}\u0000${l.externalId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const num = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v);

function row(l: NormalizedListing): Prisma.Sql {
  const imageUrls = (l.imageUrls ?? []).filter((u) => typeof u === 'string');
  return Prisma.sql`(
    gen_random_uuid(), ${l.portal}, ${l.externalId}, ${l.url}, ${l.title},
    ${l.address ?? null}, ${l.zip ?? null}, ${l.city ?? null}, ${num(l.lat)}::float8, ${num(l.lng)}::float8,
    ${num(l.rooms)}::numeric, ${num(l.m2)}::numeric,
    ${num(l.coldRentEur)}::numeric, ${num(l.warmRentEur)}::numeric, ${num(l.depositEur)}::numeric,
    ${l.availableFrom ?? null}::date, ${l.landlordType ?? null},
    ${l.description ?? null}, ${imageUrls}::text[], ${l.raw === undefined ? null : JSON.stringify(l.raw)}::jsonb,
    ${makeFingerprint(l)}, ${classifyExclusion(l)}
  )`;
}

/**
 * F2.2: stores a crawl's listings. A listing is new only when the insert on (portal, external_id) really
 * inserts it (`xmax = 0`); a listing seen before just gets `last_seen_at` refreshed. For each new row a
 * `match` job is queued in the same transaction, so a crash can never leave a new listing without its
 * match job (or a match job without its listing). A baseline crawl (F2.3) queues none.
 */
export async function ingestListings(
  db: PrismaClient,
  boss: PgBoss,
  listings: NormalizedListing[],
  context: IngestContext,
): Promise<IngestResult> {
  const unique = dedupe(listings);
  if (unique.length === 0) return { found: 0, newIds: [] };

  const newIds = await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; inserted: boolean }[]>(Prisma.sql`
      INSERT INTO listings (
        id, portal, external_id, url, title,
        address, zip, city, lat, lng,
        rooms, m2, cold_rent_eur, warm_rent_eur, deposit_eur,
        available_from, landlord_type, description, image_urls, raw, fingerprint, exclusion
      )
      VALUES ${Prisma.join(unique.map(row))}
      ON CONFLICT (portal, external_id) DO UPDATE SET last_seen_at = now(), gone_at = NULL
      RETURNING id, (xmax = 0) AS inserted`);

    const inserted = rows.filter((r) => r.inserted).map((r) => r.id);
    if (context.baseline) return inserted;
    const jobDb = fromPrisma(tx);
    for (const listingId of inserted) {
      const data: MatchJobData = { listingId, crawlRunId: context.crawlRunId };
      await boss.send(MATCH_QUEUE, data, { db: jobDb });
    }
    return inserted;
  });

  return { found: unique.length, newIds };
}
