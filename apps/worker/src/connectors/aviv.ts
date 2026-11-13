import type { NormalizedListing, PortalConnector, SearchParams } from '@apartment-hunter/shared';
import { assertPortalUrl } from './block.js';
import {
  readCards,
  uniqueListings,
  type BrowserSearchOptions,
  type CardConfig,
  type RawCard,
} from './browser.js';
import { clean, findEuro, findM2, findRooms, findZip } from './text.js';

// Immowelt and Immonet run on the same platform (AVIV group) with the same result cards.

type AvivPortal = 'immowelt' | 'immonet';

export const AVIV_CARDS: CardConfig = {
  cards: [
    '[data-testid="serp-core-classified-card-testid"]',
    'article:has(a[href*="/expose/"])',
  ],
  link: 'a[href*="/expose/"]',
  fields: {
    price: '[data-testid="cardmfe-price-testid"]',
    // "3 Zimmer · 68 m² · 2. Geschoss"
    keyfacts: '[data-testid="cardmfe-keyfacts-testid"]',
    // "Wiehre, Freiburg im Breisgau (79102)"
    address: '[data-testid="cardmfe-description-box-address"]',
    title: '[data-testid="cardmfe-description-box-text-test-id"]',
  },
};

const EXPOSE_ID = /\/expose\/([^/?#]+)/;

export function normalizeAviv(portal: AvivPortal, card: RawCard): NormalizedListing | null {
  const externalId = card.href ? EXPOSE_ID.exec(card.href)?.[1] : undefined;
  if (!externalId || !card.href) return null;

  const priceText = card.fields.price ?? card.text;
  const rent = findEuro(priceText);
  const isWarm = /warm/i.test(priceText) && !/kalt/i.test(priceText);
  const facts = card.fields.keyfacts ?? card.text;
  const address = clean(card.fields.address);

  return {
    portal,
    externalId,
    url: card.href.split('?')[0],
    title: clean(card.fields.title) ?? clean(card.linkTitle) ?? portal,
    address,
    zip: findZip(address),
    rooms: findRooms(facts),
    m2: findM2(facts),
    coldRentEur: isWarm ? null : rent,
    warmRentEur: isWarm ? rent : null,
    imageUrls: card.img ? [card.img] : [],
    raw: card,
  };
}

class AvivConnector implements PortalConnector {
  readonly autoApplySupported = false;

  constructor(
    readonly portal: AvivPortal,
    private readonly options: BrowserSearchOptions,
  ) {}

  async search({ searchUrl }: SearchParams): Promise<NormalizedListing[]> {
    assertPortalUrl(this.portal, searchUrl);
    const cards = await readCards(this.portal, searchUrl, AVIV_CARDS, this.options);
    return uniqueListings(cards.map((card) => normalizeAviv(this.portal, card)));
  }
}

export class ImmoweltConnector extends AvivConnector {
  constructor(options: BrowserSearchOptions = {}) {
    super('immowelt', options);
  }
}

export class ImmonetConnector extends AvivConnector {
  constructor(options: BrowserSearchOptions = {}) {
    super('immonet', options);
  }
}
