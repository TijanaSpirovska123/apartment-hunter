import { PortalBlockedError, type NormalizedListing, type PortalConnector, type SearchParams } from '@apartment-hunter/shared';
import { pickKleinanzeigenLocation } from '@apartment-hunter/shared/geo';
import { assertNotBlockedStatus, assertPortalUrl, blockReasonForPage } from './block.js';
import {
  BROWSER_USER_AGENT,
  readCards,
  uniqueListings,
  type BrowserSearchOptions,
  type CardConfig,
  type RawCard,
} from './browser.js';
import { clean, findEuro, findM2, findRooms } from './text.js';

// Layout as of 2026-11 uses utility classes ("flex p-medium ...") that change often, so cards are
// read by structure and content instead: every <span> and <p> is collected and recognised by text.
export const KLEINANZEIGEN_CARDS: CardConfig = {
  cards: ['article[data-adid]'],
  link: 'h3 a[href], h2 a[href]',
  attrs: ['data-adid', 'data-href'],
  fields: { title: 'h3, h2' },
  lists: {
    // includes "79199 Kirchzarten" and "(7 km)", "Von Privat"
    spans: 'span',
    // description, "35 m² · 1 Zi.", "850 €"
    paragraphs: 'p',
  },
};

const BASE = 'https://www.kleinanzeigen.de';
const LOCATION = /^(\d{5})\s+(.+)$/;
const SHORT = 40;

/** The list price for flats to rent is the cold rent. */
export function normalizeKleinanzeigen(card: RawCard): NormalizedListing | null {
  const externalId = card.attrs['data-adid'];
  const href = card.href ?? (card.attrs['data-href'] ? BASE + card.attrs['data-href'] : null);
  if (!externalId || !href) return null;

  const spans = (card.lists.spans ?? []).map((s) => clean(s) ?? '');
  const paragraphs = (card.lists.paragraphs ?? []).map((p) => clean(p) ?? '');
  const short = paragraphs.filter((p) => p.length <= SHORT);

  const location = spans.map((s) => LOCATION.exec(s)).find((m) => m !== null);
  const facts = short.find((p) => /m²|Zi\./.test(p)) ?? null;
  const price = short.find((p) => /€/.test(p)) ?? null;
  const description = paragraphs.reduce<string | null>(
    (longest, p) => (p.length > SHORT && p.length > (longest?.length ?? 0) ? p : longest),
    null,
  );
  const landlord = spans.find((s) => /^von privat|gewerblich/i.test(s)) ?? '';

  return {
    portal: 'kleinanzeigen',
    externalId,
    url: href,
    title: clean(card.fields.title) ?? clean(card.linkTitle) ?? 'Kleinanzeigen',
    address: location ? `${location[1]} ${location[2]}` : null,
    zip: location?.[1] ?? null,
    city: clean(location?.[2]),
    rooms: findRooms(facts),
    m2: findM2(facts),
    coldRentEur: findEuro(price),
    landlordType: /privat/i.test(landlord) ? 'private' : /gewerblich/i.test(landlord) ? 'commercial' : null,
    description,
    imageUrls: card.img ? [card.img] : [],
    raw: card,
  };
}

export class KleinanzeigenConnector implements PortalConnector {
  readonly portal = 'kleinanzeigen' as const;
  readonly autoApplySupported = false;

  constructor(private readonly options: BrowserSearchOptions = {}) {}

  async search({ searchUrl }: SearchParams): Promise<NormalizedListing[]> {
    assertPortalUrl(this.portal, searchUrl);
    const cards = await readCards(this.portal, searchUrl, KLEINANZEIGEN_CARDS, this.options);
    return uniqueListings(cards.map(normalizeKleinanzeigen));
  }
}

/**
 * F1.7: Kleinanzeigen's own location id for a town, from the place suggestions its search box uses
 * (`/s-ort-empfehlungen.json?query=<town>`). One small request, run on the Kleinanzeigen crawl queue.
 * Null when Kleinanzeigen knows no such town.
 * @throws PortalBlockedError on a blocking status or a captcha/block page instead of JSON.
 */
export async function lookUpKleinanzeigen(town: string): Promise<{ id: number; label: string } | null> {
  const url = `${BASE}/s-ort-empfehlungen.json?query=${encodeURIComponent(town)}`;
  const response = await fetch(url, {
    headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json', 'Accept-Language': 'de-DE,de;q=0.9' },
    signal: AbortSignal.timeout(20_000),
  });
  assertNotBlockedStatus('kleinanzeigen', response.status);
  const text = await response.text();
  let suggestions: Record<string, unknown>;
  try {
    suggestions = JSON.parse(text) as Record<string, unknown>;
  } catch {
    const reason = blockReasonForPage({ text });
    if (reason) throw new PortalBlockedError('kleinanzeigen', reason);
    throw new Error(`Kleinanzeigen place lookup answered HTTP ${response.status} without JSON`);
  }
  const id = pickKleinanzeigenLocation(suggestions, town);
  if (id === null) return null;
  const label = suggestions[`_${id}`];
  return { id, label: typeof label === 'string' ? label : town };
}
