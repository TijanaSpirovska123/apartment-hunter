import { parseEuro, parseGermanNumber, type NormalizedListing, type PortalConnector, type SearchParams } from '@apartment-hunter/shared';
import { assertPortalUrl } from './block.js';
import {
  readCards,
  uniqueListings,
  type BrowserSearchOptions,
  type CardConfig,
  type RawCard,
} from './browser.js';
import { clean, findZip } from './text.js';

// F2.7: immosuchmaschine.de is an aggregator. Its result page (e.g. /k/freiburg-im-breisgau/wohnung-mieten,
// sorted "Aktuellste zuerst" by default) lists flats from ohne-makler.net, wohnglück.de,
// regionalimmobilien24.de, 1a-immobilienmarkt.de and others; each card links to the flat on its source
// site, or to an immosuchmaschine.de exposé that does. Layout as of 2026-11-24 (one headless visit).
// Cards marked "vergeben" (class `inactive`) are let already and are skipped.
export const IMMOSUCHMASCHINE_CARDS: CardConfig = {
  cards: ['li.block_item[id^="item_"]:not(.inactive)'],
  // The photo link (source site) or, for exposé-hosted cards, the "auf …" link to the exposé.
  link: 'a.objectLink[href^="http"]',
  attrs: ['id'],
  fields: {
    title: '.data_title',
    zipcity: '.data_zipcity',
    price: '.data_price dd',
    size: '.data_size dd',
    rooms: '.data_rooms dd',
    site: '.site_name',
    created: '.data_created',
    description: '.data_desc',
  },
  lists: { tags: '.data_tags li' },
  // "mehr anzeigen" / "weniger anzeigen" links and the hidden rest of the text.
  strip: '.show_more, .show_less, .more, svg',
};

const ID = /^item_(\d+)$/;

/** Drops the tracking parameters immosuchmaschine adds to source links (`utm_*`). */
export function cleanSourceUrl(href: string): string {
  try {
    const url = new URL(href);
    // Collected first: deleting while iterating the live key list would skip entries.
    const tracking = Array.from(url.searchParams.keys()).filter((key) => key.startsWith('utm_'));
    for (const key of tracking) url.searchParams.delete(key);
    return url.href;
  } catch {
    return href;
  }
}

/**
 * "Zollhallenstraße 14, 79106 Freiburg • Wohnung mieten" → address, zip and town.
 * The town can be a Freiburg district ("79102 Wiehre"); the area check goes by postcode first.
 */
export function parseZipCity(text: string | null): { address: string | null; zip: string | null; city: string | null } {
  const place = clean(text?.split('•')[0]);
  if (!place) return { address: null, zip: null, city: null };
  const zip = findZip(place);
  const city = zip ? clean(place.slice(place.indexOf(zip) + zip.length).replace(/^[\s,]+/, '')) : null;
  return { address: place, zip, city };
}

/** The listed "Miete / Monat" is taken as the cold rent, like on Kleinanzeigen. */
export function normalizeImmosuchmaschine(card: RawCard): NormalizedListing | null {
  const externalId = ID.exec(card.attrs.id ?? '')?.[1];
  if (!externalId || !card.href) return null;

  const { address, zip, city } = parseZipCity(card.fields.zipcity);
  const site = clean(card.fields.site?.replace(/^auf\s+/i, ''));
  const title = clean(card.fields.title) ?? clean(card.linkTitle) ?? 'immosuchmaschine.de';
  const description = clean(card.fields.description);
  const tags = card.lists.tags ?? [];

  return {
    portal: 'immosuchmaschine',
    externalId,
    url: cleanSourceUrl(card.href),
    title,
    address,
    zip,
    city,
    rooms: parseGermanNumber(card.fields.rooms),
    m2: parseGermanNumber(card.fields.size),
    coldRentEur: parseEuro(card.fields.price),
    description: [description, tags.length ? `Merkmale: ${tags.join(', ')}` : null, site ? `Quelle: ${site}` : null]
      .filter(Boolean)
      .join('\n\n') || null,
    imageUrls: card.img ? [card.img] : [],
    raw: card,
  };
}

export class ImmosuchmaschineConnector implements PortalConnector {
  readonly portal = 'immosuchmaschine' as const;
  /** The flats live on other sites; the owner sends by hand there (F4.4 Copy & open). */
  readonly autoApplySupported = false;

  constructor(private readonly options: BrowserSearchOptions = {}) {}

  async search({ searchUrl }: SearchParams): Promise<NormalizedListing[]> {
    assertPortalUrl(this.portal, searchUrl);
    const cards = await readCards(this.portal, searchUrl, IMMOSUCHMASCHINE_CARDS, this.options);
    return uniqueListings(cards.map(normalizeImmosuchmaschine));
  }
}
