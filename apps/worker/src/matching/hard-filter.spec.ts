import { hardFilter, type FilterListing, type FilterSearch } from './hard-filter.js';

const search: FilterSearch = {
  minRooms: 2,
  maxRooms: 3.5,
  minM2: 45,
  maxM2: null,
  minRentEur: null,
  maxRentEur: 1100,
  areaZips: ['79098', '79102', '79211'],
  areaPlaces: ['Freiburg', 'Denzlingen'],
  centre: null,
  radiusKm: null,
};

const flat = (over: Partial<FilterListing> = {}): FilterListing => ({
  zip: '79102',
  city: 'Freiburg im Breisgau',
  address: null,
  rooms: 2.5,
  m2: 60,
  coldRentEur: 850,
  warmRentEur: 1050,
  exclusion: null,
  location: null,
  ...over,
});

describe('hardFilter (F3.1)', () => {
  it('passes a flat inside every bound', () => {
    expect(hardFilter(flat(), search)).toEqual([]);
  });

  it('checks rent, rooms and m² with every reason listed', () => {
    expect(hardFilter(flat({ warmRentEur: 1250, rooms: 1, m2: 30 }), search)).toEqual([
      'rent 1.250 € above 1.100 €',
      'rooms 1 below 2',
      'm² 30 below 45',
    ]);
    expect(hardFilter(flat({ rooms: 4 }), search)).toEqual(['rooms 4 above 3,5']);
  });

  it('compares warm rent, or cold rent when the warm rent is unknown', () => {
    expect(hardFilter(flat({ warmRentEur: 1150, coldRentEur: 900 }), search)).toEqual(['rent 1.150 € above 1.100 €']);
    expect(hardFilter(flat({ warmRentEur: null, coldRentEur: 900 }), search)).toEqual([]);
    expect(hardFilter(flat({ warmRentEur: null, coldRentEur: 1200 }), search)).toEqual(['rent 1.200 € above 1.100 €']);
  });

  it('lets unknown values pass and ignores bounds the search leaves open', () => {
    expect(hardFilter(flat({ rooms: null, m2: null, warmRentEur: null, coldRentEur: null }), search)).toEqual([]);
    expect(hardFilter(flat({ m2: 200 }), search)).toEqual([]); // no max m²
  });

  it('checks the area by postcode first', () => {
    expect(hardFilter(flat({ zip: '79312', city: 'Emmendingen' }), search)).toEqual(['postcode 79312 outside the area']);
    expect(hardFilter(flat({ zip: '79211', city: 'Denzlingen' }), search)).toEqual([]);
  });

  it('falls back to the town name when the listing has no postcode (WG-Gesucht)', () => {
    expect(hardFilter(flat({ zip: null, city: 'Freiburg im Breisgau', address: 'Herrenstraße' }), search)).toEqual([]);
    expect(hardFilter(flat({ zip: null, city: 'Lahr', address: 'Marktplatz 1' }), search)).toEqual(['Lahr outside the area']);
    expect(hardFilter(flat({ zip: null, city: null, address: null }), search)).toEqual([]); // nothing to go on
  });

  it('matches town names without accents', () => {
    const s = { ...search, areaZips: [], areaPlaces: ['Bötzingen'] };
    expect(hardFilter(flat({ zip: null, city: 'Botzingen' }), s)).toEqual([]);
  });

  it('fails swap offers, short-term lets and wanted ads for every search', () => {
    expect(hardFilter(flat({ exclusion: 'swap' }), search)).toEqual(['swap offer']);
    expect(hardFilter(flat({ exclusion: 'short_term', rooms: 1 }), search)).toEqual(['short-term let', 'rooms 1 below 2']);
    const open: FilterSearch = { ...search, minRooms: null, maxRooms: null, minM2: null, maxRentEur: null, areaZips: [], areaPlaces: [] };
    expect(hardFilter(flat({ exclusion: 'wanted' }), open)).toEqual(['wanted ad, not an offer']);
  });

  describe('radius around the search\'s place (F1.7)', () => {
    const leipzig = { ...search, areaZips: [], areaPlaces: [], centre: { lat: 51.342, lng: 12.3747 }, radiusKm: 10 };

    it('passes a flat within the radius and fails one outside, with the distance', () => {
      expect(hardFilter(flat({ zip: '04109', city: 'Leipzig', location: { lat: 51.34, lng: 12.38 } }), leipzig)).toEqual([]);
      expect(hardFilter(flat({ zip: '04808', city: 'Wurzen', location: { lat: 51.37, lng: 12.74 } }), leipzig)).toEqual([
        '04808 Wurzen is 26 km away (more than 10 km)',
      ]);
    });

    it('lets a flat with an unknown place pass, like any unknown value', () => {
      expect(hardFilter(flat({ zip: null, city: null, location: null }), leipzig)).toEqual([]);
    });

    it('towns or postcodes in the search still narrow it down', () => {
      const narrowed = { ...leipzig, areaZips: ['04109'] };
      expect(hardFilter(flat({ zip: '04229', location: { lat: 51.32, lng: 12.33 } }), narrowed)).toEqual(['postcode 04229 outside the area']);
    });
  });
});
