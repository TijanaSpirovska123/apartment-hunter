import type { PrismaClient } from '@apartment-hunter/db';

/**
 * A search URL that has not been crawled successfully for this long starts over with a baseline: after a
 * long pause, everything posted meanwhile (and, after the 5-day cleanup, older flats too) would otherwise
 * arrive as "new" in one flood. A laptop that is off overnight stays well inside it.
 */
export const BASELINE_AFTER_HOURS = 24;

/**
 * F2.3: true when this crawl is a baseline for the search URL: there is no successful crawl (`ok` or
 * `empty`) of the same portal and URL in the last `BASELINE_AFTER_HOURS` (F1.6: by any search; runs made
 * before F1.6 belong to a search and still count, so moving the URLs to the Portals page starts no baseline). A baseline crawl stores
 * what it finds but queues no match jobs, so nothing it finds is ever notified. Checked before the current
 * run is recorded. Blocked or failed crawls do not count: the next successful one is still the baseline.
 */
export async function isBaselineCrawl(
  db: PrismaClient,
  target: { portal: string; url: string },
  now = new Date(),
): Promise<boolean> {
  const since = new Date(now.getTime() - BASELINE_AFTER_HOURS * 3_600_000);
  const recent = await db.crawlRun.count({
    where: {
      portal: target.portal,
      searchUrl: target.url,
      status: { in: ['ok', 'empty'] },
      startedAt: { gte: since },
    },
  });
  return recent === 0;
}
