import { parseEuro, type NormalizedListing, type PortalConnector, type SearchParams } from '@apartment-hunter/shared';
import { assertPortalUrl } from './block.js';
import { readCards, uniqueListings, type BrowserSearchOptions, type CardConfig, type RawCard } from './browser.js';
import { clean, findM2, findRooms, findZip } from './text.js';

// F2.12: 1a-immobilienmarkt.de, nationwide listings from agents and private landlords. A town page
// (/suchen/<town>/wohnung-mieten.html?sort_type=newest) lists the flats in the town and "weitere … im Umkreis";
// the site has no radius in the URL (its search form posts to *.cfm pages, which robots.txt disallows). A town the
// site does not know redirects to the home page, which has no cards: the crawl is then simply empty.
// Layout as of 2026-11-25 (spike).
export const IMMOBILIENMARKT1A_CARDS: CardConfig = {
  cards: ['div.tabelle:has(input[name="marker_objekt_id"])'],
  link: 'a.tabelle_inhalt_titel_black',
  fields: {
    title: 'a.tabelle_inhalt_titel_black',
    place: '.left_information > div:last-of-type',
    price: '.single_data_price',
    company: '.object_firma .label',
  },
  lists: { boxes: '.single_data_box' },
};

const ID = /\/expose\/(\d+)\.html/;

/** "Delitzscher Straße 140, 04129 Leipzig / Eutritzsch" → address, zip and town (district after the slash dropped). */
export function parse1aPlace(text: string | null): { address: string | null; zip: string | null; city: string | null } {
  const address = clean(text);
  if (!address) return { address: null, zip: null, city: null };
  const zip = findZip(address);
  const afterZip = zip ? address.slice(address.indexOf(zip) + zip.length) : (address.split(',').at(-1) ?? '');
  return { address, zip, city: clean(afterZip.split('/')[0].replace(/^[\s,]+/, '')) };
}

/** The price is labelled "Kaltmiete" (or "Warmmiete" / "Gesamtmiete" when the landlord gave that). */
export function normalize1a(card: RawCard): NormalizedListing | null {
  const externalId = card.href ? ID.exec(card.href)?.[1] : undefined;
  if (!externalId) return null;

  const { address, zip, city } = parse1aPlace(card.fields.place);
  const boxes = card.lists.boxes ?? [];
  const priceText = card.fields.price ?? '';
  const price = parseEuro(priceText);
  const warm = /warmmiete|gesamtmiete|inkl/i.test(priceText);
  const company = clean(card.fields.company);
  return {
    portal: 'immobilienmarkt1a',
    externalId,
    url: `https://www.1a-immobilienmarkt.de/expose/${externalId}.html`,
    // The site appends " - <town>" to every title.
    title: clean(card.fields.title?.replace(/\s+-\s+[^-]+$/, '')) ?? '1a-immobilienmarkt.de',
    address,
    zip,
    city,
    rooms: findRooms(boxes.join(' · ')),
    m2: findM2(boxes.join(' · ').replace(/m&sup2;/g, 'm²')),
    coldRentEur: warm ? null : price,
    warmRentEur: warm ? price : null,
    description: company ? `Anbieter: ${company}` : null,
    imageUrls: card.img ? [card.img] : [],
    raw: card,
  };
}

export class Immobilienmarkt1aConnector implements PortalConnector {
  readonly portal = 'immobilienmarkt1a' as const;
  /** Contact goes through the exposé's form; the owner sends by hand (F4.4 Copy & open). */
  readonly autoApplySupported = false;

  constructor(private readonly options: BrowserSearchOptions = {}) {}

  async search({ searchUrl }: SearchParams): Promise<NormalizedListing[]> {
    assertPortalUrl(this.portal, searchUrl);
    const cards = await readCards(this.portal, searchUrl, IMMOBILIENMARKT1A_CARDS, this.options);
    return uniqueListings(cards.map(normalize1a));
  }
}
