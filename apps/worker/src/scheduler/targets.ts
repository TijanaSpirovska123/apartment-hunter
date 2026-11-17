import { createHash } from 'node:crypto';
import {
  CHECK_INTERVALS,
  isCrawlPortal,
  isPortalSearchUrl,
  type CheckInterval,
  type CRAWL_PORTALS,
} from '@apartment-hunter/shared';

export type CrawlPortal = (typeof CRAWL_PORTALS)[number];

/** The columns of a saved search the scheduler needs. */
export interface SearchForCrawl {
  id: string;
  name: string;
  active: boolean;
  portals: string[];
  portalSearchUrls: unknown;
  checkInterval: string;
}

/** One thing to crawl: a portal search URL of an active search. */
export interface CrawlTarget {
  searchId: string;
  searchName: string;
  portal: CrawlPortal;
  url: string;
  interval: CheckInterval;
  /** pg-boss singletonKey: at most one waiting crawl per target. */
  key: string;
}

/** What a crawl job carries. The search is read again when the job runs. */
export interface CrawlJobData {
  searchId: string;
  portal: CrawlPortal;
  url: string;
}

export const crawlQueue = (portal: CrawlPortal) => `crawl-${portal}`;

export function targetKey(searchId: string, portal: string, url: string): string {
  return `${searchId}:${portal}:${createHash('sha256').update(url).digest('hex').slice(0, 16)}`;
}

function intervalOf(search: SearchForCrawl): CheckInterval {
  return (CHECK_INTERVALS as readonly string[]).includes(search.checkInterval)
    ? (search.checkInterval as CheckInterval)
    : '4min';
}

function urlsOf(search: SearchForCrawl, portal: string): string[] {
  const all = search.portalSearchUrls as Record<string, unknown> | null;
  const list = all && Array.isArray(all[portal]) ? (all[portal] as unknown[]) : [];
  return [...new Set(list.filter((u): u is string => typeof u === 'string'))];
}

/** Every URL to crawl: active searches, crawlable portals the search selected, valid URLs only. */
export function crawlTargets(searches: SearchForCrawl[]): CrawlTarget[] {
  return searches.flatMap((search) => {
    if (!search.active) return [];
    return search.portals.filter(isCrawlPortal).flatMap((portal) =>
      urlsOf(search, portal)
        .filter((url) => isPortalSearchUrl(portal, url))
        .map((url) => ({
          searchId: search.id,
          searchName: search.name,
          portal,
          url,
          interval: intervalOf(search),
          key: targetKey(search.id, portal, url),
        })),
    );
  });
}

/**
 * Why a queued crawl must not run any more (paused, deleted, portal or URL removed), or null when it
 * should. Checked when the job starts, so pausing takes effect within one cycle.
 */
export function skipReason(search: SearchForCrawl | null, job: CrawlJobData): string | null {
  if (!search) return 'search deleted';
  if (!search.active) return 'search paused';
  if (!isCrawlPortal(job.portal)) return `${String(job.portal)} is not crawled`;
  if (!search.portals.includes(job.portal)) return `${job.portal} removed from the search`;
  if (!urlsOf(search, job.portal).includes(job.url)) return 'URL removed from the search';
  return null;
}
