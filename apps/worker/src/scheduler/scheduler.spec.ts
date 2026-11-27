import { PortalBlockedError } from '@apartment-hunter/shared';
import { runCrawl, type CrawlDeps } from './crawl.js';
import {
  crawlPlan,
  crawlTargets,
  skipReason,
  targetKey,
  type CrawlJobData,
  type CrawlTarget,
  type PortalUrlRow,
  type SearchForCrawl,
} from './targets.js';
import { lastRunKey, scheduleDue, type TickDeps } from './tick.js';
import { createPortalPacer, gapSeconds, portalGapSeconds, startDelaySeconds } from './timing.js';

const WG1 = 'https://www.wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html';
const WG2 = 'https://www.wg-gesucht.de/wohnungen-in-Emmendingen.398.2.1.0.html';
const IS24 = 'https://www.immobilienscout24.de/Suche/radius/wohnung-mieten?geocoordinates=47.99591;7.85222;20.0';
const IW = 'https://www.immowelt.de/suche/freiburg/wohnungen/mieten';

const search = (over: Partial<SearchForCrawl> = {}): SearchForCrawl => ({
  id: 's1',
  userId: 'u1',
  name: 'Freiburg',
  active: true,
  portals: ['wggesucht', 'immoscout24', 'immowelt', 'kleinanzeigen'],
  checkInterval: '4min',
  city: null,
  centerLat: null,
  centerLng: null,
  radiusKm: null,
  ...over,
});

/** F1.7: a search with its own place: Leipzig, 10 km. */
const leipzig = (over: Partial<SearchForCrawl> = {}) =>
  search({ id: 'l1', name: 'Leipzig', city: 'Leipzig', centerLat: 51.342, centerLng: 12.3747, radiusKm: 10, ...over });
const IS24_LEIPZIG = 'https://www.immobilienscout24.de/Suche/radius/wohnung-mieten?geocoordinates=51.34200;12.37470;10.0';
const WG_LEIPZIG = 'https://www.wg-gesucht.de/wohnungen-in-Leipzig.77.2.1.0.html';
const KA_LEIPZIG = 'https://www.kleinanzeigen.de/s-wohnung-mieten/leipzig/c203l4233r10';

/** The owner's Portals page: two WG-Gesucht towns, ImmoScout24, Immowelt (never crawled); none for Kleinanzeigen. */
const row = (portal: string, url: string, userId = 'u1'): PortalUrlRow => ({ userId, portal, url });
const URLS: PortalUrlRow[] = [row('wggesucht', WG1), row('wggesucht', WG2), row('immoscout24', IS24), row('immowelt', IW)];

const at = (iso: string) => new Date(iso);

describe('timing', () => {
  it.each([
    ['4min', 180, 300],
    ['10min', 480, 720],
    ['hourly', 3300, 3900],
    ['daily', 84_600, 88_200],
  ] as const)('%s waits between %i and %i s', (interval, min, max) => {
    expect(gapSeconds(interval, () => 0)).toBe(min);
    expect(gapSeconds(interval, () => 0.999_999)).toBe(max);
    expect(gapSeconds(interval, () => 0.5)).toBe((min + max) / 2);
  });

  it('never crawls a URL more often than the shortest gap', () => {
    for (let i = 0; i < 1000; i++) expect(gapSeconds('4min')).toBeGreaterThanOrEqual(180);
  });

  it('starts a never-crawled URL within a minute', () => {
    expect(startDelaySeconds('4min', null, at('2026-11-17T10:00:00Z'), () => 0.5)).toBe(30);
  });

  it('waits one jittered gap after the last crawl started', () => {
    // last 10:00:00, gap 240 s → due 10:04:00; now 10:01:00 → 180 s
    expect(startDelaySeconds('4min', at('2026-11-17T10:00:00Z'), at('2026-11-17T10:01:00Z'), () => 0.5)).toBe(180);
  });

  it('starts an overdue URL (worker was down) within a minute, not all at once', () => {
    const delay = startDelaySeconds('hourly', at('2026-11-17T06:00:00Z'), at('2026-11-17T10:00:00Z'), () => 0.25);
    expect(delay).toBe(15);
  });
});

describe('crawl targets (F1.6: per portal URL)', () => {
  it('one target per URL of each ticked, crawled portal; Immowelt and portals without URLs are left out', () => {
    const targets = crawlTargets([search()], URLS);
    expect(targets.map((t) => [t.portal, t.url])).toEqual([
      ['wggesucht', WG1],
      ['wggesucht', WG2],
      ['immoscout24', IS24],
    ]);
    expect(new Set(targets.map((t) => t.key)).size).toBe(3);
  });

  it('skips paused searches, unticked portals, other users and URLs on the wrong site', () => {
    expect(crawlTargets([search({ active: false })], URLS)).toEqual([]);
    expect(crawlTargets([search({ portals: ['kleinanzeigen'] })], URLS)).toEqual([]);
    expect(crawlTargets([search({ userId: 'u2' })], URLS)).toEqual([]);
    expect(crawlTargets([search()], [row('wggesucht', 'https://evil.example/x')])).toEqual([]);
  });

  it('crawls a URL used by several searches once, at the fastest interval', () => {
    const targets = crawlTargets(
      [
        search({ id: 's1', name: 'Daily one', checkInterval: 'daily' }),
        search({ id: 's2', name: 'Hourly one', checkInterval: 'hourly', portals: ['wggesucht'] }),
        search({ id: 's3', name: 'Other user', userId: 'u2', checkInterval: '4min', portals: ['wggesucht'] }),
      ],
      [...URLS, row('wggesucht', WG1, 'u2')],
    );
    expect(targets.map((t) => [t.url, t.interval, t.searchNames])).toEqual([
      [WG1, '4min', ['Daily one', 'Hourly one', 'Other user']],
      [WG2, 'hourly', ['Daily one', 'Hourly one']],
      [IS24, 'daily', ['Daily one']],
    ]);
  });

  it('falls back to every 4 min for an unknown interval', () => {
    expect(crawlTargets([search({ checkInterval: '1min' })], URLS)[0]?.interval).toBe('4min');
  });

  it('keys are stable per portal and URL', () => {
    expect(targetKey('wggesucht', WG1)).toBe(targetKey('wggesucht', WG1));
    expect(targetKey('wggesucht', WG1)).not.toBe(targetKey('wggesucht', WG2));
  });
});

describe("crawl plan from a search's place (F1.7)", () => {
  it("builds each ticked portal's URLs from the place; Kleinanzeigen once its town is looked up", () => {
    const before = crawlPlan([leipzig()], []);
    expect(before.lookups).toEqual(['Leipzig']);
    expect(before.targets.map((t) => t.url)).toEqual(expect.arrayContaining([IS24_LEIPZIG, WG_LEIPZIG]));
    expect(before.targets.some((t) => t.portal === 'kleinanzeigen')).toBe(false);

    const after = crawlPlan([leipzig()], [], new Map([['Leipzig', 4233]]));
    expect(after.lookups).toEqual([]);
    expect(after.targets.find((t) => t.portal === 'kleinanzeigen')?.url).toBe(KA_LEIPZIG);
  });

  it('adds the extra URLs of ticked portals, and a paused search reads nothing', () => {
    const plan = crawlPlan([leipzig()], URLS, new Map([['Leipzig', 4233]]));
    expect(plan.targets.map((t) => t.url)).toEqual(expect.arrayContaining([WG1, WG2, IS24, WG_LEIPZIG]));
    expect(crawlPlan([leipzig({ active: false })], URLS)).toEqual({ targets: [], lookups: [] });
  });
});

describe('skipReason (checked when a queued crawl starts)', () => {
  const job: CrawlJobData = { portal: 'wggesucht', url: WG1 };
  it.each([
    ['runs while an active search uses it', [search()], URLS, null],
    ['every search deleted', [], URLS, 'no active search uses this URL'],
    ['search paused', [search({ active: false })], URLS, 'no active search uses this URL'],
    ['portal unticked', [search({ portals: ['immoscout24'] })], URLS, 'no active search uses this URL'],
    ['URL removed', [search()], [row('wggesucht', WG2)], 'no active search uses this URL'],
  ])('%s', (_, searches, urls, expected) => {
    expect(skipReason(crawlTargets(searches, urls), job)).toBe(expected);
  });
});

describe('scheduleDue (the minute tick)', () => {
  function deps(searches: SearchForCrawl[], last = new Map<string, Date>(), paused = new Map<string, Date>()) {
    const sent: { queue: string; data: CrawlJobData; options: { singletonKey: string; startAfter: number } }[] = [];
    const waiting = new Set<string>();
    const d: TickDeps = {
      activeSearches: async () => searches.filter((s) => s.active),
      portalUrls: async () => URLS,
      locationIds: async () => new Map(),
      lastStarts: async () => last,
      pausedPortals: async () => paused,
      // Mimics the `stately` queue: a second waiting job for the same key is refused.
      send: async (queue, data, options) => {
        if (waiting.has(options.singletonKey)) return null;
        waiting.add(options.singletonKey);
        sent.push({ queue, data, options });
        return `job-${sent.length}`;
      },
      now: () => at('2026-11-17T10:01:00Z'),
      random: () => 0.5,
      log: () => undefined,
    };
    return { d, sent, waiting };
  }

  it('queues each URL on its portal queue, timed from its own last crawl', async () => {
    const last = new Map([[lastRunKey('wggesucht', WG1), at('2026-11-17T10:00:00Z')]]);
    const { d, sent } = deps([search()], last);
    expect(await scheduleDue(d)).toEqual({ targets: 3, queued: 3 });
    expect(sent.map((s) => [s.queue, s.data.url, s.options.startAfter])).toEqual([
      ['crawl-wggesucht', WG1, 180], // crawled at 10:00 → next ≈ 10:04
      ['crawl-wggesucht', WG2, 30], // never crawled → within the minute
      ['crawl-immoscout24', IS24, 30],
    ]);
  });

  it('is a no-op for URLs that already have a waiting crawl', async () => {
    const { d } = deps([search()]);
    await scheduleDue(d);
    expect(await scheduleDue(d)).toEqual({ targets: 3, queued: 0 });
  });

  it('a portal paused after a block page gets nothing before its pause ends (F2.4)', async () => {
    const paused = new Map([['wggesucht', at('2026-11-17T10:31:00Z')]]); // 30 min from now
    const { d, sent } = deps([search()], new Map(), paused);
    await scheduleDue(d);
    const wg = sent.filter((s) => s.queue === 'crawl-wggesucht').map((s) => s.options.startAfter);
    expect(wg).toEqual([1830, 1830]); // 1800 s pause + random spread (0.5 × 60)
    expect(sent.find((s) => s.queue === 'crawl-immoscout24')?.options.startAfter).toBe(30); // other portals unaffected
  });

  it('queues a Kleinanzeigen town lookup on the Kleinanzeigen queue, once (F1.7)', async () => {
    const { d, sent } = deps([leipzig({ portals: ['kleinanzeigen'] })]);
    expect(await scheduleDue(d)).toEqual({ targets: 0, queued: 1 });
    expect(sent).toEqual([
      {
        queue: 'crawl-kleinanzeigen',
        data: { portal: 'kleinanzeigen', url: '', locate: 'Leipzig' },
        options: { singletonKey: 'kleinanzeigen:locate:Leipzig', startAfter: 30 },
      },
    ]);
    expect((await scheduleDue(d)).queued).toBe(0);
  });

  it('queues nothing for a paused search', async () => {
    const { d, sent } = deps([search({ active: false })]);
    expect(await scheduleDue(d)).toEqual({ targets: 0, queued: 0 });
    expect(sent).toEqual([]);
  });
});

describe('runCrawl (one job)', () => {
  const job: CrawlJobData = { portal: 'wggesucht', url: WG1 };
  function deps(
    found: SearchForCrawl | null,
    result: () => Promise<unknown[]>,
    baseline = false,
    pausedUntil: Date | null = null,
    lastStartedAt: Date | null = null,
  ) {
    const targets: CrawlTarget[] = crawlTargets(found ? [found] : [], URLS);
    const located: string[] = [];
    const runs: { started?: object; finished?: object; ingestedWith?: object } = {};
    const events: string[] = [];
    const searched: string[] = [];
    const paced: string[] = [];
    const d: CrawlDeps = {
      currentPlan: async () => ({ targets, lookups: found?.city ? [found.city] : [] }),
      locate: async (_, town) => {
        located.push(town);
        if (town === 'Blocked') throw new PortalBlockedError('kleinanzeigen', 'captcha');
        return town === 'Leipzig' ? 4233 : null;
      },
      isBaseline: async () => baseline,
      pausedUntil: async () => pausedUntil,
      lastStartedAt: async () => lastStartedAt,
      now: () => at('2026-11-17T10:01:00Z'),
      pace: async (portal) => {
        paced.push(portal);
        return 0;
      },
      onBlocked: async (portal, reason) => {
        events.push(`blocked ${portal}: ${reason}`);
      },
      onSuccess: async (portal) => {
        events.push(`success ${portal}`);
      },
      startRun: async (run) => {
        runs.started = run;
        return 'run-1';
      },
      finishRun: async (_, r) => {
        runs.finished = r;
      },
      search: async (_, url) => {
        searched.push(url);
        return (await result()) as never;
      },
      ingest: async (listings, context) => {
        runs.ingestedWith = context;
        return { found: listings.length, new: listings.length - 1 };
      },
      log: () => undefined,
    };
    return { d, runs, searched, events, located, paced };
  }

  it('crawls, stores the listings and records the run with the new count', async () => {
    const { d, runs, searched, events, paced } = deps(search(), async () => [{}, {}, {}]);
    expect(await runCrawl(job, d)).toEqual({ status: 'ok', found: 3, new: 2, baseline: false });
    expect(paced).toEqual(['wggesucht']); // asked the pacer before the request
    expect(searched).toEqual([WG1]);
    expect(runs.started).toEqual({ portal: 'wggesucht', searchUrl: WG1, baseline: false });
    expect(runs.ingestedWith).toEqual({ crawlRunId: 'run-1', baseline: false });
    expect(runs.finished).toEqual({ status: 'ok', found: 3, new: 2, error: null });
    expect(events).toEqual(['success wggesucht']); // ends any block episode
  });

  it('never crawls a URL twice within 3 min, whatever queued the job (F1.6)', async () => {
    const recent = deps(search(), async () => [{}], false, null, at('2026-11-17T09:59:30Z'));
    expect(await runCrawl(job, recent.d)).toEqual({
      status: 'skipped',
      reason: 'crawled 90 s ago (at least 180 s between two crawls)',
    });
    expect(recent.searched).toEqual([]);
    const older = deps(search(), async () => [{}], false, null, at('2026-11-17T09:58:00Z'));
    expect((await runCrawl(job, older.d)).status).toBe('ok');
  });

  it('does not touch a portal that is paused after a block page (F2.4)', async () => {
    const { d, runs, searched } = deps(search(), async () => [{}], false, new Date('2026-11-17T10:30:00Z'));
    expect(await runCrawl(job, d)).toEqual({
      status: 'skipped',
      reason: 'portal paused after a block page until 10:30 UTC',
    });
    expect(searched).toEqual([]);
    expect(runs.started).toBeUndefined();
  });

  it('a baseline crawl is recorded as one and stores without match jobs (F2.3)', async () => {
    const { d, runs } = deps(search(), async () => [{}, {}], true);
    expect(await runCrawl(job, d)).toEqual({ status: 'ok', found: 2, new: 1, baseline: true });
    expect(runs.started).toMatchObject({ baseline: true });
    expect(runs.ingestedWith).toEqual({ crawlRunId: 'run-1', baseline: true });
  });

  it('a search paused after the crawl was queued is not crawled (stops within one cycle)', async () => {
    const { d, runs, searched } = deps(search({ active: false }), async () => []);
    expect(await runCrawl(job, d)).toEqual({ status: 'skipped', reason: 'no active search uses this URL' });
    expect(searched).toEqual([]);
    expect(runs.started).toBeUndefined();
  });

  it('records a block page as blocked, without throwing, and reports the block (F2.4)', async () => {
    const { d, runs, events } = deps(search(), async () => {
      throw new PortalBlockedError('wggesucht', 'captcha page');
    });
    expect(await runCrawl(job, d)).toEqual({ status: 'blocked', found: 0, new: 0, baseline: false });
    expect(runs.finished).toEqual({ status: 'blocked', found: 0, new: 0, error: 'captcha page' });
    expect(events).toEqual(['blocked wggesucht: captcha page']);
  });

  it('records other failures as errors, and an empty page as empty', async () => {
    const failing = deps(search(), async () => {
      throw new Error('net::ERR_TIMED_OUT');
    });
    expect(await runCrawl(job, failing.d)).toEqual({ status: 'error', found: 0, new: 0, baseline: false });
    expect(failing.events).toEqual([]); // an ordinary error is neither a block nor a success
    const empty = deps(search(), async () => []);
    expect(await runCrawl(job, { ...empty.d, ingest: async () => ({ found: 0, new: 0 }) })).toEqual({
      status: 'empty',
      found: 0,
      new: 0,
      baseline: false,
    });
  });

  it('a lookup job asks the portal for the town and records the id (F1.7)', async () => {
    const lookup: CrawlJobData = { portal: 'kleinanzeigen', url: '', locate: 'Leipzig' };
    const { d, located, searched } = deps(leipzig(), async () => []);
    expect(await runCrawl(lookup, d)).toEqual({ status: 'located', town: 'Leipzig', locationId: 4233 });
    expect(located).toEqual(['Leipzig']);
    expect(searched).toEqual([]);
  });

  it('skips a lookup no search needs any more, and pauses the portal on a block page', async () => {
    const lookup: CrawlJobData = { portal: 'kleinanzeigen', url: '', locate: 'Leipzig' };
    const none = deps(null, async () => []);
    expect(await runCrawl(lookup, none.d)).toEqual({ status: 'skipped', reason: 'no longer needed' });
    expect(none.located).toEqual([]);

    const blocked = deps(leipzig({ city: 'Blocked' }), async () => []);
    expect(await runCrawl({ ...lookup, locate: 'Blocked' }, blocked.d)).toEqual({ status: 'skipped', reason: 'blocked: captcha' });
    expect(blocked.events).toEqual(['blocked kleinanzeigen: captcha']);
  });
});

describe('createPortalPacer (the same calm pace for every portal, owner 2026-11-27)', () => {
  it('makes the next request to the same portal wait for the rest of its gap; portals do not wait for each other', async () => {
    let clock = 0;
    const slept: number[] = [];
    const pace = createPortalPacer(() => 120, () => clock, async (ms) => {
      slept.push(ms);
      clock += ms;
    });
    expect(await pace('kleinanzeigen')).toBe(0);
    expect(await pace('wggesucht')).toBe(0);
    clock += 30_000;
    expect(await pace('kleinanzeigen')).toBe(90_000);
    expect(await pace('wggesucht')).toBe(0);
    clock += 200_000;
    expect(await pace('immoscout24')).toBe(0);
    expect(await pace('immoscout24')).toBe(120_000);
    expect(slept).toEqual([90_000, 120_000]);
  });

  it('draws each gap between 90 and 150 s', () => {
    expect(portalGapSeconds(() => 0)).toBe(90);
    expect(portalGapSeconds(() => 0.5)).toBe(120);
    expect(portalGapSeconds(() => 0.9999)).toBe(150);
  });
});
