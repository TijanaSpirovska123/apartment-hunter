import { crawlQueue, crawlTargets, type CrawlJobData, type SearchForCrawl } from './targets.js';
import { startDelaySeconds } from './timing.js';

export interface TickDeps {
  activeSearches(): Promise<SearchForCrawl[]>;
  /** Start of the latest crawl run per target, keyed by `lastRunKey(searchId, portal, url)`. */
  lastStarts(searchIds: string[]): Promise<Map<string, Date>>;
  /** F2.4: portals paused after a block page, with the end of the pause. */
  pausedPortals(): Promise<Map<string, Date>>;
  /** pg-boss send; resolves null when a crawl for that singletonKey is already waiting. */
  send(queue: string, data: CrawlJobData, options: { singletonKey: string; startAfter: number }): Promise<string | null>;
  now(): Date;
  random: () => number;
  log(message: string): void;
}

export const lastRunKey = (searchId: string, portal: string, url: string) => `${searchId}|${portal}|${url}`;

/**
 * Runs every minute. Makes sure every target has one waiting crawl, due one jittered interval after its
 * last crawl started. A target that already has a waiting crawl is left alone (the queue's `stately`
 * policy turns the send into a no-op), so this is safe to run as often as needed.
 */
export async function scheduleDue(deps: TickDeps): Promise<{ targets: number; queued: number }> {
  const targets = crawlTargets(await deps.activeSearches());
  if (targets.length === 0) return { targets: 0, queued: 0 };
  const last = await deps.lastStarts([...new Set(targets.map((t) => t.searchId))]);
  const paused = await deps.pausedPortals();
  const now = deps.now();
  let queued = 0;
  for (const t of targets) {
    const lastStartedAt = last.get(lastRunKey(t.searchId, t.portal, t.url)) ?? null;
    let startAfter = startDelaySeconds(t.interval, lastStartedAt, now, deps.random);
    const pausedUntil = paused.get(t.portal);
    if (pausedUntil) {
      // Nothing on a paused portal before its pause ends; then spread out again.
      const untilEnd = Math.ceil((pausedUntil.getTime() - now.getTime()) / 1000);
      startAfter = Math.max(startAfter, untilEnd + Math.round(deps.random() * 60));
    }
    const id = await deps.send(
      crawlQueue(t.portal),
      { searchId: t.searchId, portal: t.portal, url: t.url },
      { singletonKey: t.key, startAfter },
    );
    if (id) {
      queued += 1;
      const at = new Date(now.getTime() + startAfter * 1000).toISOString().slice(11, 19);
      deps.log(`[scheduler] ${t.portal} “${t.searchName}” next crawl at ${at} UTC (in ${startAfter} s)`);
    }
  }
  return { targets: targets.length, queued };
}
