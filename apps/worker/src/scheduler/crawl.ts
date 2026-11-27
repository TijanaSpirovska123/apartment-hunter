import { isPortalBlockedError, type NormalizedListing } from '@apartment-hunter/shared';
import { shortUrl, skipReason, type CrawlJobData, type CrawlPortal, type CrawlTarget } from './targets.js';
import { MIN_GAP_SECONDS } from './timing.js';

export type CrawlStatus = 'ok' | 'empty' | 'blocked' | 'error';

export type CrawlOutcome =
  | { status: 'skipped'; reason: string }
  | { status: 'located'; town: string; locationId: number | null }
  | { status: CrawlStatus; found: number; new: number; baseline: boolean };

export interface CrawlDeps {
  /** The URLs to crawl and towns to look up right now (re-read per job, so pausing works within one cycle). */
  currentPlan(): Promise<{ targets: CrawlTarget[]; lookups: string[] }>;
  /**
   * F1.7: looks a town up on the portal and stores the result (null: the portal knows no such town).
   * @throws PortalBlockedError on a captcha or block page.
   */
  locate(portal: CrawlPortal, town: string): Promise<number | null>;
  /** F2.4: end of the portal's pause after a block page, or null when it is not paused. */
  pausedUntil(portal: CrawlPortal): Promise<Date | null>;
  /** Start of the latest crawl of this URL, if any. */
  lastStartedAt(target: { portal: CrawlPortal; url: string }): Promise<Date | null>;
  now(): Date;
  /** F2.4: pause the portal, mark its accounts blocked, alert the owner once per episode. */
  onBlocked(portal: CrawlPortal, reason: string): Promise<void>;
  /** F2.4: a successful crawl ends a block episode. */
  onSuccess(portal: CrawlPortal): Promise<void>;
  /** F2.3: true when this is the first successful crawl of the URL (or the first after a long gap). */
  isBaseline(target: { portal: CrawlPortal; url: string }): Promise<boolean>;
  /** Inserts a `crawl_runs` row in state `running`; returns its id. */
  startRun(run: { portal: CrawlPortal; searchUrl: string; baseline: boolean }): Promise<string>;
  finishRun(id: string, result: { status: CrawlStatus; found: number; new: number; error: string | null }): Promise<void>;
  search(portal: CrawlPortal, url: string): Promise<NormalizedListing[]>;
  /** Stores the listings (F2.2); returns how many were found and how many were new to the database. */
  ingest(
    listings: NormalizedListing[],
    context: { crawlRunId: string; baseline: boolean },
  ): Promise<{ found: number; new: number }>;
  /** Waits until the portal may be asked again (PORTAL_GAP, 90–150 s for every portal); returns the milliseconds waited. */
  pace(portal: CrawlPortal): Promise<number>;
  log(message: string): void;
}

async function paced(portal: CrawlPortal, deps: CrawlDeps): Promise<void> {
  const waited = await deps.pace(portal);
  if (waited > 0) deps.log(`[crawl] ${portal}: waited ${Math.round(waited / 1000)} s (calm pace between requests)`);
}

/**
 * One crawl job: checks the URL is still used by an active search (so pausing works within one cycle),
 * runs the portal connector, stores the listings (F2.2) and records the run. Never throws: the next cycle
 * is the retry.
 */
export async function runCrawl(job: CrawlJobData, deps: CrawlDeps): Promise<CrawlOutcome> {
  const plan = await deps.currentPlan();
  if (job.locate !== undefined) return runLookup(job.portal, job.locate, plan.lookups, deps);
  const reason = skipReason(plan.targets, job);
  if (reason) {
    deps.log(`[crawl] ${job.portal} ${shortUrl(job.url)} skipped: ${reason}`);
    return { status: 'skipped', reason };
  }
  const last = await deps.lastStartedAt({ portal: job.portal, url: job.url });
  const ago = last ? Math.round((deps.now().getTime() - last.getTime()) / 1000) : null;
  if (ago !== null && ago < MIN_GAP_SECONDS) {
    const why = `crawled ${ago} s ago (at least ${MIN_GAP_SECONDS} s between two crawls)`;
    deps.log(`[crawl] ${job.portal} ${shortUrl(job.url)} skipped: ${why}`);
    return { status: 'skipped', reason: why };
  }
  const pausedUntil = await deps.pausedUntil(job.portal);
  if (pausedUntil) {
    const why = `portal paused after a block page until ${pausedUntil.toISOString().slice(11, 16)} UTC`;
    deps.log(`[crawl] ${job.portal} skipped: ${why}`);
    return { status: 'skipped', reason: why };
  }

  await paced(job.portal, deps);
  const baseline = await deps.isBaseline({ portal: job.portal, url: job.url });
  const runId = await deps.startRun({ portal: job.portal, searchUrl: job.url, baseline });
  const started = Date.now();
  let outcome: { status: CrawlStatus; found: number; new: number; error: string | null };
  try {
    const listings = await deps.search(job.portal, job.url);
    const stored = await deps.ingest(listings, { crawlRunId: runId, baseline });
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
    `[crawl] ${job.portal} ${shortUrl(job.url)}: ${outcome.status}, ${outcome.found} listings, ${outcome.new} new` +
      (baseline && outcome.status === 'ok' ? ' (baseline: stored, nobody notified)' : '') +
      ` (${seconds} s)` +
      (outcome.error ? ` — ${outcome.error}` : ''),
  );
  return { status: outcome.status, found: outcome.found, new: outcome.new, baseline };
}

/** F1.7: one town lookup (Kleinanzeigen's location id). Never throws, like a crawl. */
async function runLookup(portal: CrawlPortal, town: string, needed: string[], deps: CrawlDeps): Promise<CrawlOutcome> {
  if (!needed.includes(town)) {
    deps.log(`[crawl] ${portal} lookup “${town}” skipped: no longer needed`);
    return { status: 'skipped', reason: 'no longer needed' };
  }
  const pausedUntil = await deps.pausedUntil(portal);
  if (pausedUntil) {
    const why = `portal paused after a block page until ${pausedUntil.toISOString().slice(11, 16)} UTC`;
    deps.log(`[crawl] ${portal} lookup “${town}” skipped: ${why}`);
    return { status: 'skipped', reason: why };
  }
  try {
    await paced(portal, deps);
    const locationId = await deps.locate(portal, town);
    deps.log(
      locationId === null
        ? `[crawl] ${portal} does not know “${town}”; asked again in a day`
        : `[crawl] ${portal} “${town}” is location ${locationId}; its search URL is crawled from the next tick`,
    );
    return { status: 'located', town, locationId };
  } catch (error) {
    if (isPortalBlockedError(error)) {
      deps.log(`[crawl] ${portal} lookup “${town}”: blocked — ${error.reason}`);
      await deps.onBlocked(portal, error.reason.slice(0, 500));
      return { status: 'skipped', reason: `blocked: ${error.reason}` };
    }
    deps.log(`[crawl] ${portal} lookup “${town}” failed: ${(error as Error).message}`);
    return { status: 'skipped', reason: 'lookup failed' };
  }
}
