import { isPortalBlockedError, type NormalizedListing } from '@apartment-hunter/shared';
import { skipReason, type CrawlJobData, type CrawlPortal, type SearchForCrawl } from './targets.js';

export type CrawlStatus = 'ok' | 'empty' | 'blocked' | 'error';

export type CrawlOutcome =
  | { status: 'skipped'; reason: string }
  | { status: CrawlStatus; found: number; new: number; baseline: boolean };

export interface CrawlDeps {
  findSearch(id: string): Promise<SearchForCrawl | null>;
  /** F2.4: end of the portal's pause after a block page, or null when it is not paused. */
  pausedUntil(portal: CrawlPortal): Promise<Date | null>;
  /** F2.4: pause the portal, mark its accounts blocked, alert the owner once per episode. */
  onBlocked(portal: CrawlPortal, reason: string): Promise<void>;
  /** F2.4: a successful crawl ends a block episode. */
  onSuccess(portal: CrawlPortal): Promise<void>;
  /** F2.3: true when this is the first successful crawl of the URL (or the first after a long gap). */
  isBaseline(target: { searchId: string; portal: CrawlPortal; url: string }): Promise<boolean>;
  /** Inserts a `crawl_runs` row in state `running`; returns its id. */
  startRun(run: { portal: CrawlPortal; searchId: string; searchUrl: string; baseline: boolean }): Promise<string>;
  finishRun(id: string, result: { status: CrawlStatus; found: number; new: number; error: string | null }): Promise<void>;
  search(portal: CrawlPortal, url: string): Promise<NormalizedListing[]>;
  /** Stores the listings (F2.2); returns how many were found and how many were new to the database. */
  ingest(
    listings: NormalizedListing[],
    context: { searchId: string; crawlRunId: string; baseline: boolean },
  ): Promise<{ found: number; new: number }>;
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
  const pausedUntil = await deps.pausedUntil(job.portal);
  if (pausedUntil) {
    const why = `portal paused after a block page until ${pausedUntil.toISOString().slice(11, 16)} UTC`;
    deps.log(`[crawl] ${job.portal} skipped: ${why}`);
    return { status: 'skipped', reason: why };
  }

  const baseline = await deps.isBaseline({ searchId: job.searchId, portal: job.portal, url: job.url });
  const runId = await deps.startRun({ portal: job.portal, searchId: job.searchId, searchUrl: job.url, baseline });
  const started = Date.now();
  let outcome: { status: CrawlStatus; found: number; new: number; error: string | null };
  try {
    const listings = await deps.search(job.portal, job.url);
    const stored = await deps.ingest(listings, { searchId: job.searchId, crawlRunId: runId, baseline });
    outcome = { status: stored.found > 0 ? 'ok' : 'empty', found: stored.found, new: stored.new, error: null };
  } catch (error) {
    outcome = isPortalBlockedError(error)
      ? { status: 'blocked', found: 0, new: 0, error: error.reason.slice(0, 500) }
      : { status: 'error', found: 0, new: 0, error: ((error as Error).message ?? String(error)).slice(0, 500) };
  }
  await deps.finishRun(runId, outcome);
  if (outcome.status === 'blocked') await deps.onBlocked(job.portal, outcome.error ?? 'block page');
  else if (outcome.status === 'ok' || outcome.status === 'empty') await deps.onSuccess(job.portal);

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  deps.log(
    `[crawl] ${job.portal} “${search.name}”: ${outcome.status}, ${outcome.found} listings, ${outcome.new} new` +
      (baseline && outcome.status === 'ok' ? ' (baseline: stored, nobody notified)' : '') +
      ` (${seconds} s)` +
      (outcome.error ? ` — ${outcome.error}` : ''),
  );
  return { status: outcome.status, found: outcome.found, new: outcome.new, baseline };
}
