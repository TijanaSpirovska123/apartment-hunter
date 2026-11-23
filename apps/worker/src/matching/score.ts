import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';

/** F3.2: Claude Haiku scores how well a listing fits a search's free-text description (docs/PLAN.md). */
export const SCORE_MODEL = 'claude-haiku-5-5';
/** Owner's decision in the plan: when scoring fails twice, the match gets this score and the reason says so. */
export const FALLBACK_SCORE = 50;

export const ListingScoreSchema = z.object({
  score: z.number().int(),
  must_haves_met: z.array(z.string()),
  deal_breakers_hit: z.array(z.string()),
  one_line_reason: z.string(),
});
export type ListingScore = z.infer<typeof ListingScoreSchema>;

export interface ScoreListing {
  title: string;
  portal: string;
  address: string | null;
  zip: string | null;
  city: string | null;
  rooms: number | null;
  m2: number | null;
  coldRentEur: number | null;
  warmRentEur: number | null;
  depositEur: number | null;
  availableFrom: Date | null;
  landlordType: string | null;
  description: string | null;
}

export interface ScoreSearch {
  name: string;
  description: string | null;
  minRooms: number | null;
  maxRooms: number | null;
  minM2: number | null;
  maxM2: number | null;
  minRentEur: number | null;
  maxRentEur: number | null;
  areaPlaces: string[];
}

export interface StoredScore extends ListingScore {
  /** True when Claude could not score it and `FALLBACK_SCORE` was used. */
  fallback: boolean;
}

/** Anything that can score one listing for one search; tests pass a fake. */
export type Scorer = (listing: ScoreListing, search: ScoreSearch) => Promise<ListingScore>;

const SYSTEM = `You help one person find a rental flat in Germany. You get one listing (often in German) and what
they are looking for: hard limits that the listing has already been checked against, and their own free-text
wishes. Rate how well the listing fits the wishes, from 0 (clearly not) to 100 (exactly what they want).

- Judge only what the listing says. A wish the listing does not mention is unknown: neither met nor broken.
- A wish the listing clearly contradicts (e.g. they want a balcony and it says there is none, they want quiet and
  it is above a bar) is a deal breaker and should pull the score down hard.
- With no free-text wishes, rate the overall quality of the offer for a long-term tenant (completeness, price
  for the size, condition).
- must_haves_met and deal_breakers_hit list the wishes concerned, short, in English.
- one_line_reason: one English sentence of at most 140 characters that the person reads in a notification.`;

const fmt = (v: number | null, unit: string) => (v == null ? 'unknown' : `${v.toLocaleString('de-DE')} ${unit}`);
const range = (min: number | null, max: number | null, unit: string) =>
  min == null && max == null ? 'any' : `${min ?? '…'} – ${max ?? '…'} ${unit}`;

export function scorePrompt(l: ScoreListing, s: ScoreSearch): string {
  return [
    '<listing>',
    `Portal: ${l.portal}`,
    `Title: ${l.title}`,
    `Where: ${[l.address, l.zip, l.city].filter(Boolean).join(', ') || 'unknown'}`,
    `Rooms: ${fmt(l.rooms, '')}`.trim(),
    `Size: ${fmt(l.m2, 'm²')}`,
    `Warm rent: ${fmt(l.warmRentEur, '€')}; cold rent: ${fmt(l.coldRentEur, '€')}; deposit: ${fmt(l.depositEur, '€')}`,
    `Available from: ${l.availableFrom ? l.availableFrom.toISOString().slice(0, 10) : 'unknown'}`,
    `Landlord: ${l.landlordType ?? 'unknown'}`,
    `Description: ${l.description?.trim() || '(none on the search page)'}`,
    '</listing>',
    '',
    '<looking_for>',
    `Search: ${s.name}`,
    `Area: ${s.areaPlaces.join(', ') || 'any'}`,
    `Rent: ${range(s.minRentEur, s.maxRentEur, '€')}; rooms: ${range(s.minRooms, s.maxRooms, '')}; size: ${range(s.minM2, s.maxM2, 'm²')}`,
    `Wishes: ${s.description?.trim() || '(none)'}`,
    '</looking_for>',
  ].join('\n');
}

/** The real scorer. Returns null when no API key is configured: matches then wait unscored. */
export function createClaudeScorer(apiKey = process.env.ANTHROPIC_API_KEY): Scorer | null {
  if (!apiKey) return null;
  // Retries are done by `scoreWithFallback` (exactly one, as the plan says), not by the SDK as well.
  const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 60_000 });
  return async (listing, search) => {
    const response = await client.messages.parse({
      model: SCORE_MODEL,
      max_tokens: 4000,
      output_config: { effort: 'low', format: zodOutputFormat(ListingScoreSchema) },
      system: SYSTEM,
      messages: [{ role: 'user', content: scorePrompt(listing, search) }],
    });
    if (response.stop_reason === 'refusal') throw new Error('Claude declined to score this listing');
    if (!response.parsed_output) throw new Error(`no score in the response (stop reason ${response.stop_reason})`);
    return response.parsed_output;
  };
}

/** One retry, then `FALLBACK_SCORE` (F3.2). The score is clamped to 0–100 whatever the model returns. */
export async function scoreWithFallback(
  scorer: Scorer,
  listing: ScoreListing,
  search: ScoreSearch,
  log: (m: string) => void = () => undefined,
): Promise<StoredScore> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const result = await scorer(listing, search);
      return { ...result, score: Math.min(100, Math.max(0, Math.round(result.score))), fallback: false };
    } catch (error) {
      lastError = error;
      log(`[score] attempt ${attempt} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const why = lastError instanceof Error ? lastError.message : String(lastError);
  return {
    score: FALLBACK_SCORE,
    must_haves_met: [],
    deal_breakers_hit: [],
    one_line_reason: `Not scored (Claude was unavailable: ${why.slice(0, 80)}); fallback score ${FALLBACK_SCORE}.`,
    fallback: true,
  };
}
