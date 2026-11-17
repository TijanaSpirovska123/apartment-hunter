import { isPortalBlockedError, type NormalizedListing } from '@apartment-hunter/shared';
import { skipReason, type CrawlJobData, type CrawlPortal, type SearchForCrawl } from './targets.js';

export type CrawlStatus = 'ok' | 'empty' | 'blocked' | 'error';

export type CrawlOutcome = { status: 'skipped'; reason: string } | { status: CrawlStatus; found: number; new: number };

export interface CrawlDeps {
  findSearch(id: string): Promise<SearchForCrawl | null>;
  /** Inserts a `crawl_runs` row in state `running`; returns its id. */
  startRun(run: { portal: CrawlPortal; searchId: string; searchUrl: string }): Promise<string>;
  finishRun(id: string, result: { status: CrawlStatus; found: number; new: number; error: string | null }): Promise<void>;
  search(portal: CrawlPortal, url: string): Promise<NormalizedListing[]>;
  /** Stores the listings (F2.2); returns how many were found and how many were new to the database. */
  ingest(listings: NormalizedListing[], context: { searchId: string; crawlRunId: string }): Promise<{ found: number; new: number }>;
  log(message: string): void;
}

/**
 * One crawl job: re-reads the search (a paused or edited search is skipped, so pausing works within one
 * cycle), runs the portal connector, stores the listings (F2.2) and records the run. Never throws: the next
 * cycle is the retry.
 */
export async function runCrawl(job: CrawlJobData, deps: CrawlDeps): Promise<CrawlOutcome> {
  const search = await deps.findSearch(job.searchId);
  const reason = skipReason(search, job);
  if (reason || !search) {
    deps.log(`[crawl] ${job.portal} skipped: ${reason}`);
    return { status: 'skipped', reason: reason ?? 'search deleted' };
  }

  const runId = await deps.startRun({ portal: job.portal, searchId: job.searchId, searchUrl: job.url });
  const started = Date.now();
  let outcome: { status: CrawlStatus; found: number; new: number; error: string | null };
  try {
    const listings = await deps.search(job.portal, job.url);
    const stored = await deps.ingest(listings, { searchId: job.searchId, crawlRunId: runId });
    outcome = { status: stored.found > 0 ? 'ok' : 'empty', found: stored.found, new: stored.new, error: null };
  } catch (error) {
    outcome = isPortalBlockedError(error)
      ? { status: 'blocked', found: 0, new: 0, error: error.reason.slice(0, 500) }
      : { status: 'error', found: 0, new: 0, error: ((error as Error).message ?? String(error)).slice(0, 500) };
  }
  await deps.finishRun(runId, outcome);

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  deps.log(
    `[crawl] ${job.portal} “${search.name}”: ${outcome.status}, ${outcome.found} listings, ${outcome.new} new (${seconds} s)` +
      (outcome.error ? ` — ${outcome.error}` : ''),
  );
  return { status: outcome.status, found: outcome.found, new: outcome.new };
}
