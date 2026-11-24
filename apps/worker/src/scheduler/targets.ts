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
  userId: string;
  name: string;
  active: boolean;
  portals: string[];
  checkInterval: string;
}

/** F1.6: one search URL the owner keeps on the Portals page (`portal_urls`). */
export interface PortalUrlRow {
  userId: string;
  portal: string;
  url: string;
}

/**
 * One thing to crawl: a portal search URL that at least one active search uses (it ticks the portal, and its
 * owner has the URL). Crawled once however many searches use it; every search is matched against what it finds.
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

/** What a crawl job carries. Whether the URL is still used is checked again when the job runs. */
export interface CrawlJobData {
  portal: CrawlPortal;
  url: string;
}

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

/** Every URL to crawl: valid URLs of crawlable portals that an active search of the same user ticks. */
export function crawlTargets(searches: SearchForCrawl[], urls: PortalUrlRow[]): CrawlTarget[] {
  const targets = new Map<string, CrawlTarget>();
  for (const row of urls) {
    const { portal, url } = row;
    if (!isCrawlPortal(portal) || !isPortalSearchUrl(portal, url)) continue;
    const users = searches.filter((s) => s.active && s.userId === row.userId && s.portals.includes(portal));
    if (users.length === 0) continue;
    const key = targetKey(portal, url);
    const interval = users.map(intervalOf).reduce(faster);
    const existing = targets.get(key);
    if (existing) {
      existing.interval = faster(existing.interval, interval);
      existing.searchNames = [...new Set([...existing.searchNames, ...users.map((s) => s.name)])];
    } else {
      targets.set(key, { portal, url, interval, searchNames: [...new Set(users.map((s) => s.name))], key });
    }
  }
  return [...targets.values()];
}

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
