import type {
  ApplicationRequest,
  ApplyResult,
  NormalizedListing,
  PortalConnector,
  SearchParams,
} from '@apartment-hunter/shared';
import { assertPortalUrl } from './block.js';
import {
  readCards,
  uniqueListings,
  type BrowserSearchOptions,
  type CardConfig,
  type RawCard,
} from './browser.js';
import { clean, findEuro, findGermanDate, findM2, findRooms } from './text.js';
import { applyOnWgGesucht, type WgApplyOptions } from './wggesucht-apply.js';

// Card layout as of 2026-11: the whole card is an <a class="wgg-list-card offer_list_item">.
export const WGGESUCHT_CARDS: CardConfig = {
  cards: ['a.wgg-list-card[data-id]', '.offer_list_item[data-id]'],
  link: 'a[href]',
  attrs: ['data-id'],
  // Material icon spans whose text is "apartment", "map", "location_on", ...
  strip: '.material-symbols-outlined',
  fields: {
    price: '.price-row .card-main-text',
    size: '.card-offer-property-size',
    title: '.card-offer-title-text',
    // "2-Zimmer-Wohnung Freising Innenstadt Philipp-Dirr-Straße"
    details: '.card-offer-details-text',
    // "11.11.2026 - 25.12.2026"
    availability: '.card-offer-availability',
  },
  lists: {
    // ["2-Zimmer-Wohnung", "Freising", "Philipp-Dirr-Straße"]; the district is loose text between them
    details: '.card-offer-details-text .text-nowrap',
  },
};

/** WG-Gesucht shows the total rent (warm). */
export function normalizeWgGesucht(card: RawCard): NormalizedListing | null {
  const externalId = card.attrs['data-id'];
  if (!externalId || !/^\d+$/.test(externalId) || !card.href) return null;

  const [kind, city, street] = (card.lists.details ?? []).map((part) => clean(part));
  let district = clean(card.fields.details);
  for (const known of [kind, city, street]) if (known) district = clean(district?.replace(known, ''));
  if (district === city) district = null; // "Freiburg im Breisgau Freiburg im Breisgau"
  const place = [city, district].filter(Boolean).join(' ');
  const image = card.img && !/placeholder|empty_state/.test(card.img) ? card.img : null;

  return {
    portal: 'wggesucht',
    externalId,
    url: card.href,
    title: clean(card.fields.title) ?? clean(card.linkTitle) ?? clean(kind) ?? 'WG-Gesucht',
    address: [street, place].filter(Boolean).join(', ') || null,
    city: city ?? null,
    rooms: findRooms(kind) ?? findRooms(card.fields.details),
    m2: findM2(card.fields.size) ?? findM2(card.text),
    warmRentEur: findEuro(card.fields.price) ?? findEuro(card.text),
    availableFrom: findGermanDate(card.fields.availability) ?? findGermanDate(card.text),
    imageUrls: image ? [image] : [],
    raw: card,
  };
}

export class WgGesuchtConnector implements PortalConnector {
  readonly portal = 'wggesucht' as const;
  readonly autoApplySupported = true;

  constructor(private readonly options: BrowserSearchOptions & WgApplyOptions = {}) {}

  async search({ searchUrl }: SearchParams): Promise<NormalizedListing[]> {
    assertPortalUrl(this.portal, searchUrl);
    const cards = await readCards(this.portal, searchUrl, WGGESUCHT_CARDS, this.options);
    return uniqueListings(cards.map(normalizeWgGesucht));
  }

  /** F4.3: the message through WG-Gesucht's own form, in the owner's logged-in session. */
  apply(listing: NormalizedListing, application: ApplicationRequest): Promise<ApplyResult> {
    return applyOnWgGesucht(listing, application, this.options);
  }
}
