import type { NormalizedListing } from '@apartment-hunter/shared';

/**
 * Listings the owner never wants to hear about, whatever the search (F3.1, owner's decision 2026-11-13):
 * - `swap`: Tauschwohnung / Wohnungstausch / "biete … suche …";
 * - `short_term`: Zwischenmiete, Untermiete, befristet, auf Zeit, holiday flats, or a let of a year or less
 *   ("01.12.2026 – 28.12.2026");
 * - `wanted`: someone looking for a flat ("Wohnung gesucht"), posted among the offers on Kleinanzeigen.
 */
export type Exclusion = 'swap' | 'short_term' | 'wanted';

export const EXCLUSION_LABELS: Record<Exclusion, string> = {
  swap: 'swap offer',
  short_term: 'short-term let',
  wanted: 'wanted ad, not an offer',
};

// Letters, so "Austausch" (new windows) is not a swap and "unbefristet" not "befristet".
const L = 'a-zäöüß';

const SWAP = new RegExp(`(?<![${L}])(wohnungs)?tausch`, 'i');
const OFFER_THEN_WANT = new RegExp(`(?<![${L}])biete(?![${L}])[\\s\\S]*(?<![${L}])suche(?![${L}])`, 'i');

const WANTED = new RegExp(`(?<![${L}])(suche|suchen|sucht|gesucht)(?![${L}])`, 'i');
/** "Nachmieter gesucht", "Suche Mitbewohnerin": the landlord or tenant is offering the flat. */
const LOOKING_FOR_TENANT = /mieter|nachfolger|mitbewohner/i;

const SHORT_TERM = new RegExp(
  [
    'zwischenmiete',
    'untermiete',
    `(?<![${L}])auf zeit(?![${L}])`,
    'ferienwohnung',
    'ferienapartment',
    'monteur(zimmer|wohnung|unterkunft)',
    'befrist',
  ].join('|'),
  'i',
);
/** Said to rule a time limit out, so they must not count as "befristet". */
const NOT_TIME_LIMITED = /unbefristet|nicht befristet|keine befristung|ohne befristung/gi;

const DATE = String.raw`(\d{1,2})\.(\d{1,2})\.(\d{4})`;
const DATE_RANGE = new RegExp(`${DATE}\\s*(?:-|–|—|bis)\\s*${DATE}`, 'g');
const MAX_SHORT_TERM_DAYS = 366;

function rawText(raw: unknown): string {
  // WG-Gesucht keeps the whole card text, which carries the "von – bis" dates.
  if (raw && typeof raw === 'object' && 'text' in raw && typeof raw.text === 'string') return raw.text;
  return '';
}

function hasShortDateRange(text: string): boolean {
  for (const m of text.matchAll(DATE_RANGE)) {
    const from = Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    const to = Date.UTC(Number(m[6]), Number(m[5]) - 1, Number(m[4]));
    const days = (to - from) / 86_400_000;
    if (days > 0 && days <= MAX_SHORT_TERM_DAYS) return true;
  }
  return false;
}

export function classifyExclusion(listing: Pick<NormalizedListing, 'title' | 'description' | 'raw'>): Exclusion | null {
  const title = listing.title ?? '';
  const text = [title, listing.description ?? '', rawText(listing.raw)].join('\n');

  if (SWAP.test(text) || OFFER_THEN_WANT.test(title)) return 'swap';
  if (WANTED.test(title) && !LOOKING_FOR_TENANT.test(title)) return 'wanted';
  if (SHORT_TERM.test(text.replace(NOT_TIME_LIMITED, '')) || hasShortDateRange(text)) return 'short_term';
  return null;
}
