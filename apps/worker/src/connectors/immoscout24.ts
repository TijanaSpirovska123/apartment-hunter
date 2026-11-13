import {
  PortalBlockedError,
  type NormalizedListing,
  type PortalConnector,
  type SearchParams,
} from '@apartment-hunter/shared';
import { assertNotBlockedStatus, assertPortalUrl, blockReasonForPage } from './block.js';
import { clean, findEuro, findM2, findRooms, findZip } from './text.js';

// The website blocks scrapers hard, so this reads the search through the mobile app's JSON API
// (as Fredy does). The owner pastes a normal website search URL; it is translated here.

const MOBILE_API = 'https://api.mobile.immobilienscout24.de/search/list';
const MOBILE_USER_AGENT = 'ImmoScout_27.12_26.2_._';

const REAL_ESTATE_TYPES: Record<string, string> = {
  'wohnung-mieten': 'apartmentrent',
  'haus-mieten': 'houserent',
};

/** Website query parameters the mobile API understands under the same name. */
const PASS_THROUGH = [
  'price',
  'pricetype',
  'livingspace',
  'numberofrooms',
  'exclusioncriteria',
  'equipment',
  'floor',
  'constructionyear',
  'geocoordinates',
  'centerofsearchaddress',
];

/**
 * Website search URL → mobile API URL, always sorted newest first.
 * - /Suche/de/baden-wuerttemberg/freiburg-im-breisgau/wohnung-mieten?price=-1200.0
 * - /Suche/radius/wohnung-mieten?geocoordinates=47.99;7.84;5.0
 */
export function toMobileSearchUrl(searchUrl: string): string {
  const url = assertPortalUrl('immoscout24', searchUrl);
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments[0]?.toLowerCase() !== 'suche' || segments.length < 3) {
    throw new Error('ImmoScout24 URL must be a search page: https://www.immobilienscout24.de/Suche/...');
  }

  const typeSegment = segments[segments.length - 1];
  const realEstateType = REAL_ESTATE_TYPES[typeSegment];
  if (!realEstateType) {
    throw new Error(`Unsupported ImmoScout24 search type "${typeSegment}" (use wohnung-mieten or haus-mieten)`);
  }

  const mobile = new URL(MOBILE_API);
  if (segments[1] === 'radius') {
    mobile.searchParams.set('searchType', 'radius');
  } else {
    mobile.searchParams.set('searchType', 'region');
    mobile.searchParams.set('geocodes', `/${segments.slice(1, -1).join('/')}`);
  }
  mobile.searchParams.set('realestatetype', realEstateType);
  for (const key of PASS_THROUGH) {
    const value = url.searchParams.get(key);
    if (value) mobile.searchParams.set(key, value);
  }
  mobile.searchParams.set('sorting', '-firstactivation');
  mobile.searchParams.set('pagenumber', '1');
  // The API expects geocoordinates as "lat;lng;km" with literal semicolons (HTTP 412 when encoded).
  return mobile.toString().replace(/%3B/gi, ';');
}

interface MobileItem {
  id?: string | number;
  title?: string;
  address?: { line?: string; lat?: number; lon?: number };
  attributes?: { label?: string; value?: string }[];
  titlePicture?: { preview?: string; full?: string };
  pictures?: { urlScaleAndCrop?: string }[];
}

interface MobileResponse {
  resultListItems?: { type?: string; item?: MobileItem }[];
}

/** The list price for rentals is the cold rent. */
export function normalizeImmoScoutItem(item: MobileItem): NormalizedListing | null {
  if (item.id == null) return null;
  const externalId = String(item.id);
  const values = (item.attributes ?? []).map((a) => a.value ?? '');
  const find = <T>(parse: (v: string) => T | null) =>
    values.map(parse).find((v) => v !== null) ?? null;
  const address = clean(item.address?.line);
  const image = item.titlePicture?.full ?? item.titlePicture?.preview;

  return {
    portal: 'immoscout24',
    externalId,
    url: `https://www.immobilienscout24.de/expose/${externalId}`,
    title: clean(item.title) ?? 'ImmoScout24',
    address,
    zip: findZip(address),
    lat: item.address?.lat ?? null,
    lng: item.address?.lon ?? null,
    coldRentEur: find((v) => (v.includes('€') ? findEuro(v) : null)),
    m2: find(findM2),
    rooms: find((v) => findRooms(v) ?? (/^\s*\d+([.,]5)?\s*$/.test(v) ? findRooms(`${v} Zi.`) : null)),
    imageUrls: image ? [image] : [],
    raw: item,
  };
}

export function parseMobileResponse(body: MobileResponse): NormalizedListing[] {
  return (body.resultListItems ?? [])
    .filter((entry) => entry.type === 'EXPOSE_RESULT' && entry.item)
    .map((entry) => normalizeImmoScoutItem(entry.item as MobileItem))
    .filter((listing) => listing !== null);
}

export class ImmoScout24Connector implements PortalConnector {
  readonly portal = 'immoscout24' as const;
  readonly autoApplySupported = false;

  async search({ searchUrl }: SearchParams): Promise<NormalizedListing[]> {
    const response = await fetch(toMobileSearchUrl(searchUrl), {
      method: 'POST',
      headers: {
        'User-Agent': MOBILE_USER_AGENT,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ supportedResultListTypes: [], userData: {} }),
      signal: AbortSignal.timeout(30_000),
    });
    assertNotBlockedStatus(this.portal, response.status);

    const text = await response.text();
    let body: MobileResponse;
    try {
      body = JSON.parse(text) as MobileResponse;
    } catch {
      const reason = blockReasonForPage({ text });
      if (reason) throw new PortalBlockedError(this.portal, reason);
      throw new Error(`ImmoScout24 returned non-JSON (HTTP ${response.status})`);
    }
    if (!response.ok) throw new Error(`ImmoScout24 returned HTTP ${response.status}`);
    return parseMobileResponse(body);
  }
}
