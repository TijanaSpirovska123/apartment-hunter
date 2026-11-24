import {
  crawlPlan,
  crawlQueue,
  locateKey,
  shortUrl,
  type CrawlJobData,
  type LocationIds,
  type PortalUrlRow,
  type SearchForCrawl,
} from './targets.js';
import { startDelaySeconds } from './timing.js';

export interface TickDeps {
  activeSearches(): Promise<SearchForCrawl[]>;
  /** F1.6: every user's extra portal search URLs. */
  portalUrls(): Promise<PortalUrlRow[]>;
  /** F1.7: Kleinanzeigen location ids by town (unknown towns looked up again after a day are left out). */
  locationIds(): Promise<LocationIds>;
  /** Start of the latest crawl run per URL, keyed by `lastRunKey(portal, url)`. */
  lastStarts(): Promise<Map<string, Date>>;
  /** F2.4: portals paused after a block page, with the end of the pause. */
  pausedPortals(): Promise<Map<string, Date>>;
  /** pg-boss send; resolves null when a crawl for that singletonKey is already waiting. */
  send(queue: string, data: CrawlJobData, options: { singletonKey: string; startAfter: number }): Promise<string | null>;
  now(): Date;
  random: () => number;
  log(message: string): void;
}

export const lastRunKey = (portal: string, url: string) => `${portal}|${url}`;

/**
 * Runs every minute. Makes sure every target has one waiting crawl, due one jittered interval after its
 * last crawl started. A target that already has a waiting crawl is left alone (the queue's `stately`
 * policy turns the send into a no-op), so this is safe to run as often as needed.
 */
export async function scheduleDue(deps: TickDeps): Promise<{ targets: number; queued: number }> {
  const { targets, lookups } = crawlPlan(await deps.activeSearches(), await deps.portalUrls(), await deps.locationIds());
  if (targets.length === 0 && lookups.length === 0) return { targets: 0, queued: 0 };
  const last = await deps.lastStarts();
  const paused = await deps.pausedPortals();
  const now = deps.now();
  let queued = 0;
  // F1.7: a town Kleinanzeigen has not been asked about yet; its search URL follows on the next tick.
  for (const town of lookups) {
    const pausedUntil = paused.get('kleinanzeigen');
    const startAfter = pausedUntil
      ? Math.ceil((pausedUntil.getTime() - now.getTime()) / 1000) + Math.round(deps.random() * 60)
      : Math.round(deps.random() * 60);
    const id = await deps.send(
      crawlQueue('kleinanzeigen'),
      { portal: 'kleinanzeigen', url: '', locate: town },
      { singletonKey: locateKey('kleinanzeigen', town), startAfter },
    );
    if (id) {
      queued += 1;
      deps.log(`[scheduler] kleinanzeigen: looking up “${town}” in ${startAfter} s`);
    }
  }
  for (const t of targets) {
    const lastStartedAt = last.get(lastRunKey(t.portal, t.url)) ?? null;
    let startAfter = startDelaySeconds(t.interval, lastStartedAt, now, deps.random);
    const pausedUntil = paused.get(t.portal);
    if (pausedUntil) {
      // Nothing on a paused portal before its pause ends; then spread out again.
      const untilEnd = Math.ceil((pausedUntil.getTime() - now.getTime()) / 1000);
      startAfter = Math.max(startAfter, untilEnd + Math.round(deps.random() * 60));
    }
    const id = await deps.send(
      crawlQueue(t.portal),
      { portal: t.portal, url: t.url },
      { singletonKey: t.key, startAfter },
    );
    if (id) {
      queued += 1;
      const at = new Date(now.getTime() + startAfter * 1000).toISOString().slice(11, 19);
      deps.log(`[scheduler] ${t.portal} ${shortUrl(t.url)} next crawl at ${at} UTC (in ${startAfter} s, ${t.interval})`);
    }
  }
  return { targets: targets.length, queued };
}
