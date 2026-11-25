import { parseEuro, parseGermanNumber, type NormalizedListing, type PortalConnector, type SearchParams } from '@apartment-hunter/shared';
import { assertPortalUrl } from './block.js';
import { readCards, uniqueListings, type BrowserSearchOptions, type CardConfig, type RawCard } from './browser.js';
import { clean, findZip } from './text.js';

// F2.10: ohne-makler.net, private landlords from the whole of Germany. Its town page
// (/immobilien/wohnung-mieten/<state>/<town>/?sort=date_desc&radius=<km>) lists 24 flats, newest first, within
// the radius. The whole card is the link to the exposé (/immobilie/<id>/). Layout as of 2026-11-25 (spike).
// The card shows the cold rent ("Kaltmiete (zzgl. NK)" on the exposé). When fewer flats match, the page adds
// a heading "Ähnliche Angebote außerhalb Ihrer Filter" (`#similar-listings`) followed by farther flats as its
// siblings: everything after that heading is skipped.
export const OHNEMAKLER_CARDS: CardConfig = {
  cards: ['[data-search-position]:not(#similar-listings ~ *) a[data-om-id][data-om-type="RENT"]'],
  link: 'a[data-om-id]',
  attrs: ['data-om-id'],
  fields: {
    title: 'h4',
    place: 'h4 + div > span',
    price: 'div.py-2 > span',
    rooms: '[title="Zimmer"] span',
    size: '[title="Wohnfläche"] span',
  },
  strip: 'svg',
};

const ID = /^[0-9a-z]+$/i;

/** "06114 Halle (Giebichenstein)" → zip, town and the district kept in the address. */
export function parseOhneMaklerPlace(text: string | null): { address: string | null; zip: string | null; city: string | null } {
  const place = clean(text);
  if (!place) return { address: null, zip: null, city: null };
  const zip = findZip(place);
  const rest = zip ? place.slice(place.indexOf(zip) + zip.length) : place;
  const city = clean(rest.replace(/\(.*?\)/g, '').replace(/^[\s,]+/, ''));
  return { address: place, zip, city };
}

export function normalizeOhneMakler(card: RawCard): NormalizedListing | null {
  const externalId = card.attrs['data-om-id'];
  if (!externalId || !ID.test(externalId)) return null;

  const { address, zip, city } = parseOhneMaklerPlace(card.fields.place);
  return {
    portal: 'ohnemakler',
    externalId,
    url: `https://www.ohne-makler.net/immobilie/${externalId}/`,
    title: clean(card.fields.title) ?? 'ohne-makler.net',
    address,
    zip,
    city,
    rooms: parseGermanNumber(card.fields.rooms),
    m2: parseGermanNumber(card.fields.size),
    coldRentEur: parseEuro(card.fields.price),
    // The site only carries private offers ("Privatangebot").
    landlordType: 'private',
    imageUrls: card.img ? [card.img] : [],
    raw: card,
  };
}

export class OhneMaklerConnector implements PortalConnector {
  readonly portal = 'ohnemakler' as const;
  /** No sender yet: the owner contacts the landlord on the site by hand (F4.4 Copy & open). */
  readonly autoApplySupported = false;

  constructor(private readonly options: BrowserSearchOptions = {}) {}

  async search({ searchUrl }: SearchParams): Promise<NormalizedListing[]> {
    assertPortalUrl(this.portal, searchUrl);
    const cards = await readCards(this.portal, searchUrl, OHNEMAKLER_CARDS, this.options);
    return uniqueListings(cards.map(normalizeOhneMakler));
  }
}
