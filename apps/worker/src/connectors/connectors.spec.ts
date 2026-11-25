import { PortalBlockedError } from '@apartment-hunter/shared';
import { parseSpikeArgs } from '../spike.js';
import { normalizeAviv } from './aviv.js';
import {
  assertNotBlockedStatus,
  assertPortalUrl,
  blockReasonForPage,
  blockReasonForStatus,
} from './block.js';
import { uniqueListings, type RawCard } from './browser.js';
import { normalizeImmoScoutItem, parseMobileResponse, toMobileSearchUrl } from './immoscout24.js';
import { normalize1a, parse1aPlace } from './immobilienmarkt1a.js';
import { normalizeImmosuchmaschine, parseZipCity } from './immosuchmaschine.js';
import { normalizeKleinanzeigen } from './kleinanzeigen.js';
import { normalizeOhneMakler, parseOhneMaklerPlace } from './ohnemakler.js';
import { normalizeVonovia, parseVonoviaList, vonoviaTown } from './vonovia.js';
import { findEuro, findGermanDate, findM2, findRooms, findZip } from './text.js';
import { normalizeWgGesucht } from './wggesucht.js';

// Fixtures are hand-written in the shape each portal's cards are expected to have.
// They prove the normalising logic, not that the live selectors still match: `pnpm spike` does that.

const card = (patch: Partial<RawCard>): RawCard => ({
  href: null,
  linkTitle: null,
  text: '',
  img: null,
  attrs: {},
  fields: {},
  lists: {},
  ...patch,
});

describe('text helpers', () => {
  it.each([
    ['Kaltmiete 1.150 €', 1150],
    ['850,- €', 850],
    ['650 € VB', 650],
    ['1.150,50 EUR', 1150.5],
    ['auf Anfrage', null],
  ])('findEuro(%s) → %s', (input, expected) => expect(findEuro(input)).toBe(expected));

  it.each([
    ['3 Zimmer · 68,5 m² · EG', 68.5],
    ['72 m2', 72],
    ['1.020 m²', 1020],
    ['kein Wert', null],
  ])('findM2(%s) → %s', (input, expected) => expect(findM2(input)).toBe(expected));

  it.each([
    ['3,5-Zimmer-Wohnung', 3.5],
    ['68 m²  2 Zi.', 2],
    ['3 Zimmer · 68 m²', 3],
    ['WG-Zimmer', null],
  ])('findRooms(%s) → %s', (input, expected) => expect(findRooms(input)).toBe(expected));

  it('reads German dates and postcodes', () => {
    expect(findGermanDate('frei ab 01.12.2026')).toBe('2026-12-01');
    expect(findZip('79098 Freiburg (3 km)')).toBe('79098');
  });
});

describe('block detection', () => {
  it.each([401, 403, 429])('treats HTTP %d as blocked', (status) => {
    expect(blockReasonForStatus(status)).toBe(`HTTP ${status}`);
    expect(() => assertNotBlockedStatus('immowelt', status)).toThrow(PortalBlockedError);
  });

  it('lets normal statuses through', () => {
    expect(() => assertNotBlockedStatus('immowelt', 200)).not.toThrow();
  });

  it.each([
    [{ title: 'Captcha', text: '' }, 'captcha'],
    [{ text: 'Bitte bestätigen Sie: Ich bin kein Roboter' }, 'robot check'],
    [{ text: 'Zugriff verweigert' }, 'block page'],
    [{ title: 'Just a moment...' }, 'browser challenge'],
  ])('recognises %o', (page, reason) => expect(blockReasonForPage(page)).toBe(reason));

  it('does not flag an ordinary empty result page', () => {
    expect(blockReasonForPage({ title: 'Wohnungen Freiburg', text: 'Keine Ergebnisse gefunden' })).toBeNull();
  });

  it('repairs a URL that was wrapped over two lines when pasted', () => {
    const pasted = 'https://www.immobilienscout24.de/Suche/radius/x?geocoordinates=47\n  .99;7.85;20.0';
    const url = assertPortalUrl('immoscout24', pasted);
    expect(url.searchParams.get('geocoordinates')).toBe('47.99;7.85;20.0');
  });

  it('rejects a URL from another site', () => {
    expect(() => assertPortalUrl('wggesucht', 'https://www.kleinanzeigen.de/s-wohnung-mieten')).toThrow(
      /must be on wg-gesucht.de/,
    );
    expect(assertPortalUrl('wggesucht', 'https://www.wg-gesucht.de/x.html').hostname).toBe('www.wg-gesucht.de');
  });
});

describe('WG-Gesucht', () => {
  it('normalises a card (layout as of 2026-11)', () => {
    const listing = normalizeWgGesucht(
      card({
        href: 'https://www.wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau-Wiehre.12345.html',
        linkTitle: 'Helle Wohnung mit Balkon',
        attrs: { 'data-id': '12345' },
        img: 'https://www.wg-gesucht.de/img/placeholder/empty_state_offer.svg',
        fields: {
          price: '1.150 €',
          size: '68 m²',
          title: 'Helle Wohnung mit Balkon',
          details: '3-Zimmer-Wohnung Freiburg im Breisgau Wiehre Musterstraße 5',
          availability: '01.12.2026 - 31.12.2027',
        },
        lists: { details: ['3-Zimmer-Wohnung', 'Freiburg im Breisgau', 'Musterstraße 5'] },
      }),
    );
    expect(listing).toMatchObject({
      portal: 'wggesucht',
      externalId: '12345',
      title: 'Helle Wohnung mit Balkon',
      address: 'Musterstraße 5, Freiburg im Breisgau Wiehre',
      city: 'Freiburg im Breisgau',
      rooms: 3,
      m2: 68,
      warmRentEur: 1150,
      availableFrom: '2026-12-01',
      imageUrls: [],
    });
  });

  it('skips cards without a numeric id (ads)', () => {
    expect(normalizeWgGesucht(card({ href: 'https://x', attrs: { 'data-id': 'ad-1' } }))).toBeNull();
  });
});

describe('Kleinanzeigen', () => {
  it('normalises a card by content (layout as of 2026-11), falling back to data-href', () => {
    const listing = normalizeKleinanzeigen(
      card({
        attrs: { 'data-adid': '3560314109', 'data-href': '/s-anzeige/appartement/3560314109-203-9357' },
        fields: { title: 'Stilvolles möbliertes Appartement in Altbauvilla' },
        lists: {
          spans: ['79199 Kirchzarten', '(7 km)', 'Von Privat'],
          paragraphs: [
            'Objektbeschreibung Bei diesem hellen, sehr ruhig gelegenen Studio mit 2 Zi. für 900 € ...',
            '35 m² · 1 Zi.',
            '850 €',
          ],
        },
      }),
    );
    expect(listing).toMatchObject({
      portal: 'kleinanzeigen',
      externalId: '3560314109',
      url: 'https://www.kleinanzeigen.de/s-anzeige/appartement/3560314109-203-9357',
      title: 'Stilvolles möbliertes Appartement in Altbauvilla',
      zip: '79199',
      city: 'Kirchzarten',
      rooms: 1,
      m2: 35,
      coldRentEur: 850,
      landlordType: 'private',
    });
    expect(listing?.description).toMatch(/^Objektbeschreibung/);
  });
});

describe('Immowelt / Immonet', () => {
  const avivCard = (price: string) =>
    card({
      href: 'https://www.immowelt.de/expose/2abc3de?bc=13',
      linkTitle: 'Wohnung zur Miete',
      fields: {
        price,
        keyfacts: '3 Zimmer · 68,5 m² · 2. Geschoss',
        address: 'Wiehre, Freiburg im Breisgau (79102)',
        title: 'Altbau mit Balkon',
      },
    });

  it('normalises a card as cold rent by default', () => {
    expect(normalizeAviv('immowelt', avivCard('1.150 €'))).toMatchObject({
      portal: 'immowelt',
      externalId: '2abc3de',
      url: 'https://www.immowelt.de/expose/2abc3de',
      title: 'Altbau mit Balkon',
      zip: '79102',
      rooms: 3,
      m2: 68.5,
      coldRentEur: 1150,
      warmRentEur: null,
    });
  });

  it('recognises a warm rent label', () => {
    expect(normalizeAviv('immonet', avivCard('1.300 € Warmmiete'))).toMatchObject({
      portal: 'immonet',
      coldRentEur: null,
      warmRentEur: 1300,
    });
  });
});

describe('ImmoScout24', () => {
  it('translates a region search URL to the mobile API, newest first', () => {
    const url = new URL(
      toMobileSearchUrl(
        'https://www.immobilienscout24.de/Suche/de/baden-wuerttemberg/freiburg-im-breisgau/wohnung-mieten?price=-1200.0&numberofrooms=2.0-&sorting=2&enteredFrom=x',
      ),
    );
    expect(url.origin + url.pathname).toBe('https://api.mobile.immobilienscout24.de/search/list');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      searchType: 'region',
      geocodes: '/de/baden-wuerttemberg/freiburg-im-breisgau',
      realestatetype: 'apartmentrent',
      price: '-1200.0',
      numberofrooms: '2.0-',
      sorting: '-firstactivation',
      pagenumber: '1',
    });
  });

  it('translates a radius search URL', () => {
    const mobile = toMobileSearchUrl(
      'https://www.immobilienscout24.de/Suche/radius/wohnung-mieten?geocoordinates=47.99;7.84;5.0',
    );
    const url = new URL(mobile);
    expect(url.searchParams.get('searchType')).toBe('radius');
    expect(url.searchParams.get('geocoordinates')).toBe('47.99;7.84;5.0');
    expect(url.searchParams.has('geocodes')).toBe(false);
    expect(url.search).toContain('geocoordinates=47.99;7.84;5.0');
  });

  it('rejects non-search pages', () => {
    expect(() => toMobileSearchUrl('https://www.immobilienscout24.de/expose/123')).toThrow(/search page/);
  });

  it('keeps only exposé results from the mobile response', () => {
    const listings = parseMobileResponse({
      resultListItems: [
        {
          type: 'EXPOSE_RESULT',
          item: {
            id: '150123456',
            title: 'Schöne 3-Zimmer-Wohnung',
            address: { line: 'Hauptstraße 5, 79098 Freiburg im Breisgau', lat: 47.99, lon: 7.85 },
            attributes: [{ value: '1.150 €' }, { value: '68,5 m²' }, { value: '3 Zi.' }],
            titlePicture: { full: 'https://pictures.example/1.jpg' },
          },
        },
        { type: 'ADVERTISEMENT' },
      ],
    });
    expect(listings).toHaveLength(1);
    expect(listings[0]).toMatchObject({
      externalId: '150123456',
      url: 'https://www.immobilienscout24.de/expose/150123456',
      zip: '79098',
      coldRentEur: 1150,
      m2: 68.5,
      rooms: 3,
      imageUrls: ['https://pictures.example/1.jpg'],
    });
  });

  it('reads a bare room number', () => {
    expect(normalizeImmoScoutItem({ id: 1, attributes: [{ value: '2,5' }] })?.rooms).toBe(2.5);
  });
});

describe('spike CLI arguments', () => {
  it('parses portal, URL and flags', () => {
    expect(parseSpikeArgs(['wggesucht', 'https://www.wg-gesucht.de/x.html', '--debug'])).toEqual({
      portal: 'wggesucht',
      searchUrl: 'https://www.wg-gesucht.de/x.html',
      debug: true,
      raw: false,
    });
  });

  it('rejects an unknown portal', () => {
    expect(() => parseSpikeArgs(['craigslist', 'https://x'])).toThrow(/Usage/);
  });
});

describe('uniqueListings', () => {
  it('drops nulls and repeated ids, keeping the first', () => {
    const a = { portal: 'kleinanzeigen' as const, externalId: '1', url: 'u1', title: 'first' };
    const b = { ...a, title: 'promoted copy' };
    const c = { ...a, externalId: '2' };
    expect(uniqueListings([a, null, b, c])).toEqual([a, c]);
  });
});

describe('immosuchmaschine (F2.7)', () => {
  const ism = (patch: Partial<RawCard> = {}) =>
    card({
      href: 'https://www.ohne-makler.net/immobilie/6mh288/?utm_source=immosuchmaschine&utm_campaign=listing?utm_source=immosuchmaschine',
      img: 'https://www.immosuchmaschine.de/fotos/thumbs/060/495/60495101-1795155924.jpg',
      attrs: { id: 'item_60495101' },
      fields: {
        title: 'gepflegte Wohnung zentral in Freiburg im Stadtteil Herdern',
        zipcity: '79104 Freiburg • Wohnung mieten',
        price: '€ 850,-',
        size: '65 m²',
        rooms: '2',
        site: 'auf ohne-makler.net',
        description: 'Diese gepflegte Wohnung liegt zentral …',
      },
      lists: { tags: ['Balkon'] },
      ...patch,
    });

  it('reads a card that links to the source site', () => {
    expect(normalizeImmosuchmaschine(ism())).toMatchObject({
      portal: 'immosuchmaschine',
      externalId: '60495101',
      url: 'https://www.ohne-makler.net/immobilie/6mh288/',
      title: 'gepflegte Wohnung zentral in Freiburg im Stadtteil Herdern',
      address: '79104 Freiburg',
      zip: '79104',
      city: 'Freiburg',
      rooms: 2,
      m2: 65,
      coldRentEur: 850,
      imageUrls: ['https://www.immosuchmaschine.de/fotos/thumbs/060/495/60495101-1795155924.jpg'],
    });
    expect(normalizeImmosuchmaschine(ism())?.description).toContain('Quelle: ohne-makler.net');
  });

  it('keeps the street, thousands separators and half rooms', () => {
    const listing = normalizeImmosuchmaschine(
      ism({
        href: 'https://www.immosuchmaschine.de/expose/59388549',
        fields: { zipcity: 'Zollhallenstraße 14, 79106 Freiburg • Wohnung mieten', price: '€ 1.930,-', size: '84,5 m²', rooms: '2,5' },
      }),
    );
    expect(listing).toMatchObject({
      url: 'https://www.immosuchmaschine.de/expose/59388549',
      address: 'Zollhallenstraße 14, 79106 Freiburg',
      zip: '79106',
      city: 'Freiburg',
      coldRentEur: 1930,
      m2: 84.5,
      rooms: 2.5,
      title: 'immosuchmaschine.de',
    });
  });

  it('skips cards without an id or link', () => {
    expect(normalizeImmosuchmaschine(ism({ attrs: {} }))).toBeNull();
    expect(normalizeImmosuchmaschine(ism({ href: null }))).toBeNull();
  });

  it('reads Freiburg districts as the town', () => {
    expect(parseZipCity('79102 Wiehre • Wohnung mieten')).toEqual({ address: '79102 Wiehre', zip: '79102', city: 'Wiehre' });
    expect(parseZipCity(null)).toEqual({ address: null, zip: null, city: null });
  });

  it('accepts only immosuchmaschine.de search URLs', () => {
    expect(() => assertPortalUrl('immosuchmaschine', 'https://www.immosuchmaschine.de/k/freiburg-im-breisgau/wohnung-mieten')).not.toThrow();
    expect(() => assertPortalUrl('immosuchmaschine', 'https://www.ohne-makler.net/')).toThrow();
  });
});

describe('ohne-makler.net (F2.10)', () => {
  const om = (patch: Partial<RawCard> = {}) =>
    card({
      href: 'https://www.ohne-makler.net/immobilie/306644/',
      img: 'https://media.ohne-makler.net/rs:fill:488:288/q:90/abc?sig=x',
      attrs: { 'data-om-id': '306644' },
      fields: { title: '3 Raum Wohnung', place: '06114 Halle (Giebichenstein)', price: '705 €', rooms: '1', size: '30m²' },
      ...patch,
    });

  it('reads a card (layout as of 2026-11-25): cold rent, private landlord', () => {
    expect(normalizeOhneMakler(om())).toMatchObject({
      portal: 'ohnemakler',
      externalId: '306644',
      url: 'https://www.ohne-makler.net/immobilie/306644/',
      title: '3 Raum Wohnung',
      address: '06114 Halle (Giebichenstein)',
      zip: '06114',
      city: 'Halle',
      rooms: 1,
      m2: 30,
      coldRentEur: 705,
      landlordType: 'private',
      imageUrls: ['https://media.ohne-makler.net/rs:fill:488:288/q:90/abc?sig=x'],
    });
  });

  it('keeps letter ids, thousands separators and half rooms', () => {
    expect(
      normalizeOhneMakler(om({ attrs: { 'data-om-id': 'n3ak4t' }, fields: { price: '1.250 €', rooms: '2,5', size: '74,5m²' } })),
    ).toMatchObject({ externalId: 'n3ak4t', url: 'https://www.ohne-makler.net/immobilie/n3ak4t/', coldRentEur: 1250, rooms: 2.5, m2: 74.5, title: 'ohne-makler.net' });
  });

  it('skips cards without a usable id', () => {
    expect(normalizeOhneMakler(om({ attrs: {} }))).toBeNull();
    expect(normalizeOhneMakler(om({ attrs: { 'data-om-id': '../x' } }))).toBeNull();
  });

  it('reads the place without a district or postcode', () => {
    expect(parseOhneMaklerPlace('04109 Leipzig')).toEqual({ address: '04109 Leipzig', zip: '04109', city: 'Leipzig' });
    expect(parseOhneMaklerPlace('Leipzig')).toEqual({ address: 'Leipzig', zip: null, city: 'Leipzig' });
    expect(parseOhneMaklerPlace(null)).toEqual({ address: null, zip: null, city: null });
  });

  it('accepts only ohne-makler.net search URLs', () => {
    expect(() => assertPortalUrl('ohnemakler', 'https://www.ohne-makler.net/immobilien/wohnung-mieten/sachsen/leipzig/?sort=date_desc&radius=10')).not.toThrow();
    expect(() => assertPortalUrl('ohnemakler', 'https://www.immosuchmaschine.de/')).toThrow();
  });
});

describe('Vonovia (F2.11)', () => {
  // Shape of /api/real-estate/list as the search page received it on 2026-11-25.
  const item = {
    wrk_id: '1293630005',
    titel: '3-Raum-Wohnung in Sanierung',
    strasse: 'Bornaische Str. 221',
    plz: '04279',
    ort: 'Leipzig OT Connewitz',
    preis: 588.48000000000002,
    groesse: 74.870000000000005,
    anzahl_zimmer: 3,
    preview_img_url: 'https://cdn.expose.vonovia.de/VNA-d431.jpg?width=324&crop=4:3',
    imageUrls: ['https://cdn.expose.vonovia.de/VNA-d431.jpg?width=324&crop=4:3', 'https://cdn.expose.vonovia.de/CAMP-APP_v1.jpg?width=324&crop=4:3'],
    slug: '3-raum-wohnung-in-sanierung-82-1293630005',
    vermarktungsart_kauf: '0',
    vermarktungsart_miete: '1',
    lat: 51.292869199999998,
    lng: 12.388411899999999,
  };

  it('reads a flat: cold rent, coordinates, no advert pictures', () => {
    expect(normalizeVonovia(item)).toMatchObject({
      portal: 'vonovia',
      externalId: '1293630005',
      url: 'https://www.vonovia.de/zuhause-finden/immobilien/3-raum-wohnung-in-sanierung-82-1293630005',
      title: '3-Raum-Wohnung in Sanierung',
      address: 'Bornaische Str. 221, 04279 Leipzig OT Connewitz',
      zip: '04279',
      city: 'Leipzig',
      lat: 51.2928692,
      lng: 12.3884119,
      rooms: 3,
      m2: 74.87,
      coldRentEur: 588.48,
      landlordType: 'commercial',
      imageUrls: ['https://cdn.expose.vonovia.de/VNA-d431.jpg?width=324&crop=4:3'],
    });
  });

  it('skips flats for sale and entries without id or link', () => {
    expect(normalizeVonovia({ ...item, vermarktungsart_miete: '0' })).toBeNull();
    expect(normalizeVonovia({ ...item, wrk_id: undefined })).toBeNull();
    expect(normalizeVonovia({ ...item, slug: undefined })).toBeNull();
  });

  it('reads the list answer and the town', () => {
    expect(parseVonoviaList({ paging: { info: { count: 1 } }, results: [item] })).toHaveLength(1);
    expect(parseVonoviaList({ results: null })).toEqual([]);
    expect(parseVonoviaList(null)).toEqual([]);
    expect(vonoviaTown('Breisach am Rhein OT Breisach')).toBe('Breisach am Rhein');
    expect(vonoviaTown('Markkleeberg')).toBe('Markkleeberg');
  });

  it('accepts only vonovia.de search URLs', () => {
    expect(() => assertPortalUrl('vonovia', 'https://www.vonovia.de/zuhause-finden/immobilien?city=Leipzig')).not.toThrow();
    expect(() => assertPortalUrl('vonovia', 'https://www.ohne-makler.net/')).toThrow();
  });
});

describe('1a-immobilienmarkt.de (F2.12)', () => {
  const ia = (patch: Partial<RawCard> = {}) =>
    card({
      href: 'https://www.1a-immobilienmarkt.de/expose/27865922.html',
      img: 'https://www.1a-immobilienmarkt.de/daten/436480/59/22/436480_27865922_245857_table.jpg',
      fields: {
        title: 'EUTRITZSCH + 2 RAUM MIETWOHNUNG + BALKON + AB SOFORT + NEU RENOVIERT - Leipzig',
        place: 'Delitzscher Straße 140, 04129 Leipzig / Eutritzsch',
        price: '615 EUR Kaltmiete',
        company: 'Immaxi Immobilien',
      },
      lists: { boxes: ['47,29 m² Wohnfläche', '2 Zimmer', 'Wohnung'] },
      ...patch,
    });

  it('reads a card (layout as of 2026-11-25)', () => {
    expect(normalize1a(ia())).toMatchObject({
      portal: 'immobilienmarkt1a',
      externalId: '27865922',
      url: 'https://www.1a-immobilienmarkt.de/expose/27865922.html',
      title: 'EUTRITZSCH + 2 RAUM MIETWOHNUNG + BALKON + AB SOFORT + NEU RENOVIERT',
      address: 'Delitzscher Straße 140, 04129 Leipzig / Eutritzsch',
      zip: '04129',
      city: 'Leipzig',
      rooms: 2,
      m2: 47.29,
      coldRentEur: 615,
      warmRentEur: null,
      description: 'Anbieter: Immaxi Immobilien',
    });
  });

  it('keeps a warm rent apart and skips cards without an exposé link', () => {
    expect(normalize1a(ia({ fields: { price: '1.050 EUR Warmmiete' } }))).toMatchObject({ coldRentEur: null, warmRentEur: 1050 });
    expect(normalize1a(ia({ href: 'https://www.1a-immobilienmarkt.de/' }))).toBeNull();
  });

  it('reads places without a street or district', () => {
    expect(parse1aPlace('04416 Markkleeberg')).toEqual({ address: '04416 Markkleeberg', zip: '04416', city: 'Markkleeberg' });
    expect(parse1aPlace(null)).toEqual({ address: null, zip: null, city: null });
  });
});
