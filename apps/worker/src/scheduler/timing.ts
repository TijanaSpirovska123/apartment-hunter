import type { CheckInterval } from '@apartment-hunter/shared';

/** Gap between two crawls of the same URL, in seconds: base ± jitter (F2.1, human pace). */
export const INTERVALS: Record<CheckInterval, { base: number; jitter: number }> = {
  '4min': { base: 4 * 60, jitter: 60 },
  // Owner's request, 2026-11-25: a calmer option, e.g. for Kleinanzeigen.
  '10min': { base: 10 * 60, jitter: 2 * 60 },
  hourly: { base: 60 * 60, jitter: 5 * 60 },
  daily: { base: 24 * 60 * 60, jitter: 30 * 60 },
};

/** A brand-new URL (or one overdue after downtime) starts within this many seconds, spread at random. */
export const START_SPREAD_SECONDS = 60;

/** base ± jitter, e.g. 180–300 s for "4min". `random` returns [0, 1). */
export function gapSeconds(interval: CheckInterval, random: () => number = Math.random): number {
  const { base, jitter } = INTERVALS[interval];
  return Math.round(base + (2 * random() - 1) * jitter);
}

/**
 * Seconds from `now` until the next crawl of a URL may start: one jittered gap after the previous crawl
 * started. Never crawled, or already overdue → within the next minute, spread at random so several
 * URLs do not all fire in the same second.
 */
export function startDelaySeconds(
  interval: CheckInterval,
  lastStartedAt: Date | null,
  now: Date,
  random: () => number = Math.random,
): number {
  const spread = Math.round(random() * START_SPREAD_SECONDS);
  if (!lastStartedAt) return spread;
  const dueMs = lastStartedAt.getTime() + gapSeconds(interval, random) * 1000;
  const delay = Math.round((dueMs - now.getTime()) / 1000);
  return delay > 0 ? delay : spread;
}

/**
 * Least time between any two requests to a portal, crawls and town lookups together, whatever URL or search they
 * are for (owner's decision, 2026-11-25, after Kleinanzeigen blocked the owner's IP range on login). Portals not
 * listed only have the per-URL floor and their queue's one-at-a-time rule.
 */
export const PORTAL_GAP_SECONDS: Readonly<Record<string, number>> = { kleinanzeigen: 90 };

/**
 * Remembers when each portal was last asked and makes the next request wait for the rest of its gap. In memory:
 * one worker runs each portal's queue one job at a time, so the wait also holds the queue; after a worker restart
 * the first request does not wait.
 */
export function createPortalPacer(
  gaps: Readonly<Record<string, number>> = PORTAL_GAP_SECONDS,
  now: () => number = Date.now,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): (portal: string) => Promise<number> {
  const last = new Map<string, number>();
  return async (portal) => {
    const gapMs = (gaps[portal] ?? 0) * 1000;
    const previous = last.get(portal);
    const waitMs = previous === undefined ? 0 : Math.max(0, previous + gapMs - now());
    if (waitMs > 0) await sleep(waitMs);
    last.set(portal, now());
    return waitMs;
  };
}

/**
 * Hard floor between two crawls of the same URL, whatever queued them (F1.6: right after the switch to
 * per-URL crawling, jobs queued under the old per-search keys would otherwise run next to the new ones).
 * The shortest gap the scheduler ever picks: 4 min − 60 s.
 */
export const MIN_GAP_SECONDS = INTERVALS['4min'].base - INTERVALS['4min'].jitter;
