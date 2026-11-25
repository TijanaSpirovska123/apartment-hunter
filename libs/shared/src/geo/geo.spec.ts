import {
  distanceKm,
  immoscout24Url,
  immosuchmaschineUrls,
  ohneMaklerUrls,
  vonoviaUrls,
  immobilienmarkt1aUrls,
  kleinanzeigenRadius,
  kleinanzeigenUrl,
  locateListing,
  pickKleinanzeigenLocation,
  searchSources,
  placesWithin,
  searchPlaces,
  townCentre,
  townsWithin,
  wgGesuchtUrls,
  zipCentre,
  type SearchArea,
} from './index.js';

const freiburg: SearchArea = { name: 'Freiburg im Breisgau', lat: 47.9942, lng: 7.8496, radiusKm: 20 };
const leipzig: SearchArea = { name: 'Leipzig', lat: 51.342, lng: 12.3747, radiusKm: 10 };

describe('places (F1.7)', () => {
  it('finds towns by name and by postcode', () => {
    expect(searchPlaces('Freiburg im')[0]).toMatchObject({ name: 'Freiburg im Breisgau', label: expect.stringMatching(/^79\d{3} Freiburg im Breisgau$/) });
    expect(searchPlaces('04109')).toEqual([expect.objectContaining({ zip: '04109', name: 'Leipzig' })]);
    expect(searchPlaces('muench').some((p) => p.name === 'München')).toBe(true);
    expect(searchPlaces('x')).toEqual([]);
  });

  it('measures distances in km', () => {
    expect(distanceKm(freiburg, leipzig)).toBeGreaterThan(450);
    expect(distanceKm(freiburg, leipzig)).toBeLessThan(500);
  });

  it('places a listing by coordinates, postcode, town or the postcode in its address', () => {
    expect(locateListing({ lat: 48.1, lng: 7.9 })).toEqual({ lat: 48.1, lng: 7.9 });
    expect(distanceKm(locateListing({ zip: '79312' })!, zipCentre('79312')!)).toBe(0);
    expect(distanceKm(locateListing({ city: 'Emmendingen' })!, freiburg)).toBeLessThan(20);
    expect(locateListing({ address: 'Hauptstr. 1, 04109 Leipzig' })).not.toBeNull();
    expect(locateListing({ city: 'Nirgendwo-am-See' })).toBeNull();
    expect(townCentre('Freiburg im Breisgau')).not.toBeNull();
  });

  it('lists the postcode areas inside a radius, nearest first', () => {
    const near = placesWithin(freiburg, 20);
    expect(near[0]?.name).toBe('Freiburg im Breisgau');
    expect(near.some((p) => p.name === 'Emmendingen')).toBe(true);
    expect(near.some((p) => p.name === 'Leipzig')).toBe(false);
  });
});

describe('source URLs (F1.7)', () => {
  it('ImmoScout24: one radius URL', () => {
    expect(immoscout24Url(freiburg)).toBe(
      'https://www.immobilienscout24.de/Suche/radius/wohnung-mieten?geocoordinates=47.99420;7.84960;20.0',
    );
  });

  it('Kleinanzeigen: the radius rounded up to one it knows, around the looked-up location', () => {
    expect(kleinanzeigenRadius(15)).toBe(20);
    expect(kleinanzeigenRadius(500)).toBe(200);
    expect(kleinanzeigenUrl(freiburg, 9354)).toBe('https://www.kleinanzeigen.de/s-wohnung-mieten/freiburg-im-breisgau/c203l9354r20');
    const suggestions = {
      _0: 'Deutschland',
      _27960: 'Altstadt - Freiburg im Breisgau',
      _9354: 'Freiburg im Breisgau - Baden-Württemberg',
    };
    expect(pickKleinanzeigenLocation(suggestions, 'Freiburg im Breisgau')).toBe(9354);
    expect(pickKleinanzeigenLocation({ _0: 'Deutschland', _9355: '79098 Altstadt' }, 'Freiburg')).toBe(9355);
    expect(pickKleinanzeigenLocation({ _0: 'Deutschland' }, 'Freiburg')).toBeNull();
  });

  it('WG-Gesucht: its towns inside the radius, nearest first', () => {
    const urls = wgGesuchtUrls(freiburg);
    expect(urls[0]).toBe('https://www.wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html');
    expect(urls.length).toBeLessThanOrEqual(5);
    expect(wgGesuchtUrls(leipzig)[0]).toBe('https://www.wg-gesucht.de/wohnungen-in-Leipzig.77.2.1.0.html');
  });

  it('immosuchmaschine.de: the districts the radius touches', () => {
    expect(immosuchmaschineUrls({ ...freiburg, radiusKm: 15 })).toEqual(
      expect.arrayContaining([
        'https://www.immosuchmaschine.de/k/freiburg-im-breisgau/wohnung-mieten',
        'https://www.immosuchmaschine.de/k/emmendingen/wohnung-mieten',
        'https://www.immosuchmaschine.de/k/breisgau-hochschwarzwald/wohnung-mieten',
      ]),
    );
    expect(immosuchmaschineUrls({ ...leipzig, radiusKm: 5 })).toEqual(['https://www.immosuchmaschine.de/k/leipzig/wohnung-mieten']);
  });

  it('ohne-makler.net: the nearest of its towns, with a site radius covering the search circle (F2.10)', () => {
    expect(ohneMaklerUrls({ ...leipzig, radiusKm: 10 })).toEqual([
      'https://www.ohne-makler.net/immobilien/wohnung-mieten/sachsen/leipzig/?sort=date_desc&radius=10',
    ]);
    expect(ohneMaklerUrls({ ...leipzig, radiusKm: 30 })[0]).toMatch(/\/sachsen\/leipzig\/\?sort=date_desc&radius=50$/);
    expect(ohneMaklerUrls({ ...freiburg, radiusKm: 20 })[0]).toMatch(/\/baden-wurttemberg\/freiburg[a-z-]*\/\?sort=date_desc&radius=25$/);
    // Nowhere near one of its towns: nothing to read.
    expect(ohneMaklerUrls({ name: 'Nordsee', lat: 54.5, lng: 7.0, radiusKm: 5 })).toEqual([]);
  });

  it('Vonovia: one radius search around the coordinates, newest first, at most 50 km (F2.11)', () => {
    expect(vonoviaUrls(leipzig)).toEqual([
      'https://www.vonovia.de/zuhause-finden/immobilien?rentType=miete&immoType=wohnung&city=Leipzig&latitude=51.34200&longitude=12.37470&perimeter=10&orderBy=date_asc',
    ]);
    expect(new URL(vonoviaUrls({ ...freiburg, radiusKm: 100 })[0]).searchParams.get('perimeter')).toBe('50');
  });

  it("1a-immobilienmarkt.de: the page of the search's town (F2.12)", () => {
    expect(immobilienmarkt1aUrls(freiburg)).toEqual([
      'https://www.1a-immobilienmarkt.de/suchen/freiburg-im-breisgau/wohnung-mieten.html?sort_type=newest',
    ]);
    expect(immobilienmarkt1aUrls({ ...leipzig, name: 'München' })[0]).toContain('/suchen/muenchen/');
  });
});

describe('searchSources (F1.7)', () => {
  const search = {
    portals: ['immoscout24', 'kleinanzeigen', 'wggesucht', 'immowelt'],
    city: 'Freiburg im Breisgau',
    centerLat: 47.9942,
    centerLng: 7.8496,
    radiusKm: 20,
  };
  const extra = { portal: 'wggesucht', url: 'https://www.wg-gesucht.de/wohnungen-in-Emmendingen.398.2.1.0.html' };

  it('builds URLs from the place for each ticked portal, then adds the extra URLs; never Immowelt', () => {
    const { sources, lookups } = searchSources(search, [extra], new Map([['Freiburg im Breisgau', 9354]]));
    expect(lookups).toEqual([]);
    expect(sources.filter((s) => s.portal === 'kleinanzeigen')).toEqual([
      { portal: 'kleinanzeigen', url: 'https://www.kleinanzeigen.de/s-wohnung-mieten/freiburg-im-breisgau/c203l9354r20', origin: 'place' },
    ]);
    expect(sources.some((s) => s.portal === 'immoscout24' && s.origin === 'place')).toBe(true);
    expect(sources.filter((s) => s.url === extra.url)).toHaveLength(1);
    expect(sources.some((s) => s.portal === 'immosuchmaschine')).toBe(false); // not ticked
  });

  it('asks for the Kleinanzeigen lookup first, and skips a town Kleinanzeigen does not know', () => {
    expect(searchSources(search, [], new Map()).lookups).toEqual(['Freiburg im Breisgau']);
    const unknown = searchSources(search, [], new Map([['Freiburg im Breisgau', null]]));
    expect(unknown.lookups).toEqual([]);
    expect(unknown.sources.some((s) => s.portal === 'kleinanzeigen')).toBe(false);
  });

  it('a search without a place reads only the extra URLs of its ticked portals', () => {
    const old = { ...search, city: null, centerLat: null, centerLng: null, radiusKm: null };
    expect(searchSources(old, [extra, { portal: 'immosuchmaschine', url: 'https://www.immosuchmaschine.de/k/x/wohnung-mieten' }], new Map())).toEqual({
      sources: [{ ...extra, origin: 'extra' }],
      lookups: [],
    });
  });
});

describe('townsWithin (F1.7)', () => {
  it('lists each town once, nearest first, with its postcodes', () => {
    const towns = townsWithin(freiburg, 15);
    expect(towns[0]).toMatchObject({ name: 'Freiburg im Breisgau', km: 0 });
    expect(towns[0]?.zips).toContain('79098');
    expect(towns.filter((t) => t.name === 'Freiburg im Breisgau')).toHaveLength(1);
    expect(towns.find((t) => t.name === 'Denzlingen')?.km).toBeGreaterThan(5);
    expect(townsWithin(freiburg, 50, 10)).toHaveLength(10);
  });
});
