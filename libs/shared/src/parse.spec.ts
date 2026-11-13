import {
  makeFingerprint,
  normalizeStreet,
  parseEuro,
  parseGermanNumber,
  parseM2,
  parseRooms,
} from './parse.js';

describe('parseEuro', () => {
  it.each([
    ['1.150 €', 1150],
    ['1.150,50 €', 1150.5],
    ['850 €', 850],
    ['850,- €', 850],
    ['850,50 €', 850.5],
    ['€ 1.150', 1150],
    ['12.500,00 EUR', 12500],
    ['Warmmiete: 1.234 €', 1234],
    ['1,150.50 €', 1150.5],
  ])('%s → %d', (input, expected) => {
    expect(parseEuro(input)).toBe(expected);
  });

  it('passes numbers through', () => {
    expect(parseEuro(990)).toBe(990);
  });

  it.each([[''], ['auf Anfrage'], [null], [undefined], [Number.NaN]])(
    'returns null for %s',
    (input) => {
      expect(parseEuro(input)).toBeNull();
    },
  );
});

describe('parseRooms', () => {
  it.each([
    ['3,5', 3.5],
    ['3', 3],
    ['2 Zimmer', 2],
    ['1,5-Zimmer-Wohnung', 1.5],
    ['2.5', 2.5],
  ])('%s → %d', (input, expected) => {
    expect(parseRooms(input)).toBe(expected);
  });

  it('returns null without a number', () => {
    expect(parseRooms('k. A.')).toBeNull();
  });
});

describe('parseM2', () => {
  it.each([
    ['68,5 m²', 68.5],
    ['68 m²', 68],
    ['ca. 72,25 m²', 72.25],
    ['68,5 m2', 68.5],
    ['1.020 m²', 1020],
  ])('%s → %d', (input, expected) => {
    expect(parseM2(input)).toBe(expected);
  });
});

describe('parseGermanNumber', () => {
  it('treats a repeated separator as thousands', () => {
    expect(parseGermanNumber('1.234.567')).toBe(1234567);
  });
});

describe('normalizeStreet', () => {
  it.each([
    ['Hauptstraße 5, 79098 Freiburg', 'hauptstr5'],
    ['Hauptstrasse 5', 'hauptstr5'],
    ['Hauptstr. 5', 'hauptstr5'],
    ['79098 Freiburg, Hauptstr. 5a', 'hauptstr5a'],
    ['Günterstalstraße 12', 'guenterstalstr12'],
    ['79098 Freiburg', ''],
    [null, ''],
  ])('%s → %s', (input, expected) => {
    expect(normalizeStreet(input)).toBe(expected);
  });
});

describe('makeFingerprint', () => {
  const base = { address: 'Hauptstraße 5, 79098 Freiburg', zip: '79098', m2: 68.5, warmRentEur: 1150 };

  it('joins lowercased street, zip, m² and warm rent', () => {
    expect(makeFingerprint(base)).toBe('hauptstr5|79098|69|1150');
  });

  it('matches the same flat written differently on another portal', () => {
    expect(makeFingerprint({ ...base, address: 'HAUPTSTR. 5', m2: 68.6, warmRentEur: 1150.2 })).toBe(
      makeFingerprint(base),
    );
  });

  it('differs for another flat in the same building', () => {
    expect(makeFingerprint({ ...base, m2: 54 })).not.toBe(makeFingerprint(base));
  });

  it('keeps an empty street when the portal hides it', () => {
    expect(makeFingerprint({ ...base, address: '79098 Freiburg' })).toBe('|79098|69|1150');
  });

  it.each([
    [{ zip: null }],
    [{ zip: ' ' }],
    [{ m2: null }],
    [{ warmRentEur: undefined }],
  ])('returns null when a key part is missing: %o', (patch) => {
    expect(makeFingerprint({ ...base, ...patch })).toBeNull();
  });
});
