import { createHash } from 'node:crypto';
import { CHECK_INTERVALS, isCrawlPortal, type CheckInterval, type CRAWL_PORTALS } from '@apartment-hunter/shared';
import { searchSources } from '@apartment-hunter/shared/geo';

export type CrawlPortal = (typeof CRAWL_PORTALS)[number];

/** The columns of a saved search the scheduler needs. */
export interface SearchForCrawl {
  id: string;
  userId: string;
  name: string;
  active: boolean;
  portals: string[];
  checkInterval: string;
  /** F1.7: the place the search's portal URLs are built around. */
  city: string | null;
  centerLat: number | null;
  centerLng: number | null;
  radiusKm: number | null;
}

/** F1.6: an extra search URL the owner keeps on the Portals page (`portal_urls`). */
export interface PortalUrlRow {
  userId: string;
  portal: string;
  url: string;
}

/**
 * One thing to crawl: a portal search URL that at least one active search reads (built from its place, F1.7, or
 * an extra URL of its owner for a ticked portal, F1.6). Crawled once however many searches use it; every search
 * is matched against what it finds.
 */
export interface CrawlTarget {
  portal: CrawlPortal;
  url: string;
  /** The fastest interval among the searches that use it. */
  interval: CheckInterval;
  /** Names of those searches, for the log. */
  searchNames: string[];
  /** pg-boss singletonKey: at most one waiting crawl per target. */
  key: string;
}

/**
 * What a crawl job carries. Whether the URL is still used is checked again when the job runs. A job with
 * `locate` looks a town up on the portal instead (Kleinanzeigen's location id, F1.7); it runs on the same
 * per-portal queue, so the portal still sees one request from us at a time.
 */
export interface CrawlJobData {
  portal: CrawlPortal;
  url: string;
  locate?: string;
}

/** Kleinanzeigen location ids by town name, as cached in `portal_locations` (null: unknown town). */
export type LocationIds = ReadonlyMap<string, number | null>;

export const crawlQueue = (portal: CrawlPortal) => `crawl-${portal}`;

export function targetKey(portal: string, url: string): string {
  return `${portal}:${createHash('sha256').update(url).digest('hex').slice(0, 16)}`;
}

function intervalOf(search: SearchForCrawl): CheckInterval {
  return (CHECK_INTERVALS as readonly string[]).includes(search.checkInterval)
    ? (search.checkInterval as CheckInterval)
    : '4min';
}

/** CHECK_INTERVALS is ordered fastest first. */
const faster = (a: CheckInterval, b: CheckInterval) => (CHECK_INTERVALS.indexOf(a) <= CHECK_INTERVALS.indexOf(b) ? a : b);

/**
 * Every URL to crawl, from the active searches: built from each search's place and radius for its ticked
 * portals, plus its owner's extra URLs of those portals. Also the towns Kleinanzeigen still has to look up.
 */
export function crawlPlan(
  searches: SearchForCrawl[],
  urls: PortalUrlRow[],
  locationIds: LocationIds = new Map(),
): { targets: CrawlTarget[]; lookups: string[] } {
  const targets = new Map<string, CrawlTarget>();
  const lookups = new Set<string>();
  for (const search of searches) {
    if (!search.active) continue;
    const extras = urls.filter((u) => u.userId === search.userId);
    const plan = searchSources(search, extras, locationIds);
    plan.lookups.forEach((l) => lookups.add(l));
    const interval = intervalOf(search);
    for (const { portal, url } of plan.sources) {
      const key = targetKey(portal, url);
      const existing = targets.get(key);
      if (existing) {
        existing.interval = faster(existing.interval, interval);
        if (!existing.searchNames.includes(search.name)) existing.searchNames.push(search.name);
      } else {
        targets.set(key, { portal, url, interval, searchNames: [search.name], key });
      }
    }
  }
  return { targets: [...targets.values()], lookups: [...lookups] };
}

export function crawlTargets(searches: SearchForCrawl[], urls: PortalUrlRow[], locationIds?: LocationIds): CrawlTarget[] {
  return crawlPlan(searches, urls, locationIds).targets;
}

/** The pg-boss singletonKey of a town lookup. */
export const locateKey = (portal: string, town: string) => `${portal}:locate:${town}`;

/**
 * Why a queued crawl must not run any more (every search using it paused or deleted, portal unticked, URL
 * removed), or null when it should. Checked when the job starts, so pausing takes effect within one cycle.
 */
export function skipReason(targets: CrawlTarget[], job: CrawlJobData): string | null {
  if (!isCrawlPortal(job.portal)) return `${String(job.portal)} is not crawled`;
  if (!targets.some((t) => t.portal === job.portal && t.url === job.url)) return 'no active search uses this URL';
  return null;
}

/** "wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html", for log lines. */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, '')}${u.pathname}`.slice(0, 80);
  } catch {
    return url.slice(0, 80);
  }
}
