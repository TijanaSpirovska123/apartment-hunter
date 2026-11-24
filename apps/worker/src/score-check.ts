import { stdin, stdout } from 'node:process';
import { locateListing } from '@apartment-hunter/shared/geo';
import { createInterface } from 'node:readline/promises';
import { createPrismaClient } from '@apartment-hunter/db';
import { loadRootEnv } from './env.js';
import { hardFilter } from './matching/hard-filter.js';
import { createClaudeScorer, SCORE_MODEL, scoreWithFallback } from './matching/score.js';

/**
 * F3.2 acceptance check: `pnpm score-check "<search name>"`. Shows 10 recent listings for that search,
 * asks for your 3 favourites, scores all 10 with Claude and passes when the favourites rank in the top 4.
 * Reads the database, changes nothing; costs 10 small Claude calls.
 */
const SAMPLE = 10;
const FAVOURITES = 3;
const TOP = 4;

const num = (v: { toString(): string } | null) => (v == null ? null : Number(v.toString()));

/** Picks the favourites from "2, 5 9" etc.; null unless exactly `FAVOURITES` distinct numbers in 1..max. */
export function parseFavourites(input: string, max: number): number[] | null {
  const picks = [...new Set(input.split(/[\s,;]+/).filter(Boolean).map(Number))];
  if (picks.length !== FAVOURITES || picks.some((p) => !Number.isInteger(p) || p < 1 || p > max)) return null;
  return picks;
}

/** True when every favourite (1-based sample numbers) is among the `TOP` highest scores. */
export function favouritesInTop(scores: { n: number; score: number }[], favourites: number[], top = TOP): boolean {
  // Ties count against the check: a favourite sharing 4th place with a non-favourite is not clearly ahead.
  const ranked = scores.toSorted((a, b) => b.score - a.score || (favourites.includes(a.n) ? 1 : -1));
  const best = new Set(ranked.slice(0, top).map((s) => s.n));
  return favourites.every((f) => best.has(f));
}

async function main() {
  loadRootEnv();
  const name = process.argv.slice(2).join(' ').trim();
  const scorer = createClaudeScorer();
  if (!scorer) {
    console.error('ANTHROPIC_API_KEY is not set. Add it to the .env in the repo root (console.anthropic.com → API keys).');
    process.exit(1);
  }

  const db = createPrismaClient();
  try {
    const searches = await db.search.findMany({ orderBy: { createdAt: 'asc' } });
    const search = searches.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (!search) {
      console.error(`Usage: pnpm score-check "<search name>". Your searches: ${searches.map((s) => `"${s.name}"`).join(', ') || 'none'}`);
      process.exit(1);
    }

    // Recent real offers on the search's portals; the ones passing its hard filter first.
    const recent = await db.listing.findMany({
      where: { portal: { in: search.portals }, exclusion: null },
      orderBy: { firstSeenAt: 'desc' },
      take: 60,
    });
    const passes = (l: (typeof recent)[number]) =>
      hardFilter(
        {
          ...l,
          rooms: num(l.rooms),
          m2: num(l.m2),
          coldRentEur: num(l.coldRentEur),
          warmRentEur: num(l.warmRentEur),
          location: locateListing({ ...l, lat: num(l.lat), lng: num(l.lng) }),
        },
        {
          ...search,
          minRooms: num(search.minRooms),
          maxRooms: num(search.maxRooms),
          centre: search.centerLat !== null && search.centerLng !== null ? { lat: search.centerLat, lng: search.centerLng } : null,
        },
      ).length === 0;
    const sample = [...recent.filter(passes), ...recent.filter((l) => !passes(l))].slice(0, SAMPLE);
    if (sample.length < SAMPLE) {
      console.error(`Only ${sample.length} listings stored for this search's portals; wait for more crawls.`);
      process.exit(1);
    }

    console.log(`\n10 recent listings for "${search.name}" (wishes: ${search.description || 'none'}):\n`);
    sample.forEach((l, i) => {
      const rent = num(l.warmRentEur) ?? num(l.coldRentEur);
      console.log(
        `${String(i + 1).padStart(2)}. ${l.title}\n    ${[l.city ?? l.zip, rent && `${rent} €`, l.rooms && `${num(l.rooms)} Zi.`, l.m2 && `${num(l.m2)} m²`].filter(Boolean).join(' · ')}\n    ${l.url}`,
      );
    });

    const rl = createInterface({ input: stdin, output: stdout });
    let favourites: number[] | null = null;
    while (!favourites) {
      favourites = parseFavourites(await rl.question(`\nYour ${FAVOURITES} favourites (numbers, e.g. 2,5,9): `), SAMPLE);
      if (!favourites) console.log(`Please type ${FAVOURITES} different numbers from 1 to ${SAMPLE}.`);
    }
    rl.close();

    console.log(`\nScoring with ${SCORE_MODEL}…`);
    const scoreSearch = { ...search, minRooms: num(search.minRooms), maxRooms: num(search.maxRooms) };
    const scores = [];
    for (const [i, l] of sample.entries()) {
      const listing = {
        ...l,
        rooms: num(l.rooms),
        m2: num(l.m2),
        coldRentEur: num(l.coldRentEur),
        warmRentEur: num(l.warmRentEur),
        depositEur: num(l.depositEur),
      };
      const result = await scoreWithFallback(scorer, listing, scoreSearch, console.warn);
      scores.push({ n: i + 1, score: result.score, reason: result.one_line_reason, title: l.title });
    }

    console.log('');
    for (const s of scores.toSorted((a, b) => b.score - a.score)) {
      const star = favourites.includes(s.n) ? '★' : ' ';
      console.log(`${star} ${String(s.score).padStart(3)}  #${s.n} ${s.title.slice(0, 60)}\n         ${s.reason}`);
    }
    const ok = favouritesInTop(scores, favourites);
    console.log(
      ok
        ? `\nPASS: your ${FAVOURITES} favourites are in the top ${TOP}.`
        : `\nFAIL: not all of your ${FAVOURITES} favourites are in the top ${TOP}. Tell Claude Code which ones ranked too low and why you like them.`,
    );
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1]?.endsWith('score-check.ts')) await main();
