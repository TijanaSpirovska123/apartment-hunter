import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isPortalBlockedError, type Portal } from '@apartment-hunter/shared';
import { createConnector } from './connectors/index.js';

// F0.4 soak test: `pnpm soak [--hours 24]` runs each spike URL every 5 min ± 30 s and appends one
// JSON line per run to .spike/soak-<date>.jsonl. `pnpm soak --report <file>` summarises a log.
// Human pace: portals run one after another, never in parallel. A blocked portal is paused for
// 60 min (no retries in between) and dropped from the test after 3 blocks.

export const SOAK_TARGETS: { portal: Portal; url: string }[] = [
  {
    portal: 'immoscout24',
    url: 'https://www.immobilienscout24.de/Suche/radius/wohnung-mieten?geocoordinates=47.99591;7.85222;20.0',
  },
  { portal: 'kleinanzeigen', url: 'https://www.kleinanzeigen.de/s-wohnung-mieten/freiburg/c203l9364r20' },
  { portal: 'wggesucht', url: 'https://www.wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html' },
];

const INTERVAL_MS = 5 * 60_000;
const JITTER_MS = 30_000;
const BLOCK_PAUSE_MS = 60 * 60_000;
const MAX_BLOCKS = 3;
const LOG_DIR = '.spike';

export type RunStatus = 'ok' | 'empty' | 'blocked' | 'error';

export interface RunRecord {
  at: string;
  portal: Portal;
  status: RunStatus;
  count: number;
  /** Listings not seen earlier in this soak run. */
  fresh: number;
  ms: number;
  error?: string;
}

export interface PortalSummary {
  portal: Portal;
  runs: number;
  ok: number;
  empty: number;
  blocked: number;
  errors: number;
  successRate: number;
  fresh: number;
  avgMs: number;
  firstBlockAt: string | null;
}

export function summarize(records: RunRecord[]): PortalSummary[] {
  const byPortal = new Map<Portal, RunRecord[]>();
  for (const record of records) byPortal.set(record.portal, [...(byPortal.get(record.portal) ?? []), record]);

  return [...byPortal.entries()].map(([portal, runs]) => {
    const count = (status: RunStatus) => runs.filter((r) => r.status === status).length;
    const ok = count('ok');
    return {
      portal,
      runs: runs.length,
      ok,
      empty: count('empty'),
      blocked: count('blocked'),
      errors: count('error'),
      successRate: runs.length ? Math.round((ok / runs.length) * 1000) / 10 : 0,
      fresh: runs.reduce((sum, r) => sum + r.fresh, 0),
      avgMs: runs.length ? Math.round(runs.reduce((sum, r) => sum + r.ms, 0) / runs.length) : 0,
      firstBlockAt: runs.find((r) => r.status === 'blocked')?.at ?? null,
    };
  });
}

export function formatReport(summaries: PortalSummary[]): string {
  const header =
    '| Portal | Runs | OK | Empty | Blocked | Errors | Success | New listings seen | Avg time | First block |\n' +
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
  const rows = summaries.map(
    (s) =>
      `| ${s.portal} | ${s.runs} | ${s.ok} | ${s.empty} | ${s.blocked} | ${s.errors} | ${s.successRate} % | ${s.fresh} | ${s.avgMs} ms | ${s.firstBlockAt ?? '—'} |`,
  );
  return [header, ...rows].join('\n');
}

export function nextDelay(random: () => number = Math.random): number {
  return INTERVAL_MS + Math.round((random() * 2 - 1) * JITTER_MS);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function runSoak(hours: number): Promise<void> {
  await mkdir(LOG_DIR, { recursive: true });
  const logFile = join(LOG_DIR, `soak-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.jsonl`);
  const endAt = Date.now() + hours * 3_600_000;
  const seen = new Map<Portal, Set<string>>(SOAK_TARGETS.map((t) => [t.portal, new Set()]));
  const pausedUntil = new Map<Portal, number>();
  const blocks = new Map<Portal, number>();
  console.log(`[soak] ${hours} h, logging to apps/worker/${logFile}. Stop any time with Ctrl+C.`);

  while (Date.now() < endAt) {
    for (const { portal, url } of SOAK_TARGETS) {
      if ((blocks.get(portal) ?? 0) >= MAX_BLOCKS || (pausedUntil.get(portal) ?? 0) > Date.now()) continue;

      const started = Date.now();
      const record: RunRecord = { at: new Date().toISOString(), portal, status: 'ok', count: 0, fresh: 0, ms: 0 };
      try {
        const listings = await createConnector(portal).search({ searchUrl: url });
        const known = seen.get(portal) as Set<string>;
        record.count = listings.length;
        // The first run is the baseline: nothing counts as new yet.
        record.fresh = known.size === 0 ? 0 : listings.filter((l) => !known.has(l.externalId)).length;
        for (const listing of listings) known.add(listing.externalId);
        record.status = listings.length > 0 ? 'ok' : 'empty';
      } catch (error) {
        record.error = (error as Error).message;
        if (isPortalBlockedError(error)) {
          record.status = 'blocked';
          const total = (blocks.get(portal) ?? 0) + 1;
          blocks.set(portal, total);
          pausedUntil.set(portal, Date.now() + BLOCK_PAUSE_MS);
          console.warn(
            total >= MAX_BLOCKS
              ? `[soak] ${portal} blocked ${total}×: dropped from the test.`
              : `[soak] ${portal} BLOCKED (${error.reason}): paused 60 min.`,
          );
        } else {
          record.status = 'error';
        }
      }
      record.ms = Date.now() - started;
      await appendFile(logFile, `${JSON.stringify(record)}\n`);
      console.log(`[soak] ${record.at.slice(11, 19)} ${portal}: ${record.status} ${record.count} (+${record.fresh} new) ${record.ms} ms`);
      await sleep(5_000 + Math.round(Math.random() * 5_000)); // gap between portals
    }
    await sleep(nextDelay());
  }
  console.log(`[soak] done.\n\n${formatReport(summarize(await readLog(logFile)))}`);
}

async function readLog(file: string): Promise<RunRecord[]> {
  const text = await readFile(file, 'utf8');
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as RunRecord);
}

async function main(argv: string[]): Promise<void> {
  const reportIndex = argv.indexOf('--report');
  if (reportIndex >= 0) {
    const file = argv[reportIndex + 1];
    if (!file) throw new Error('Usage: pnpm soak --report <path to soak-*.jsonl>');
    console.log(formatReport(summarize(await readLog(file))));
    return;
  }
  const hoursIndex = argv.indexOf('--hours');
  const hours = hoursIndex >= 0 ? Number(argv[hoursIndex + 1]) : 24;
  if (!Number.isFinite(hours) || hours <= 0) throw new Error('--hours must be a positive number');
  await runSoak(hours);
}

if (process.argv[1]?.endsWith('soak.ts') || process.argv[1]?.endsWith('soak.js')) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(`[soak] ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
