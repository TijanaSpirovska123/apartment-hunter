import {
  isPortalBlockedError,
  makeFingerprint,
  parseM2,
  parseRooms,
  PortalBlockedError,
  type NormalizedListing,
} from '@apartment-hunter/shared';

// Proves the api can consume the shared listing types and helpers.
describe('shared connector contract (api)', () => {
  it('builds and fingerprints a NormalizedListing', () => {
    const listing: NormalizedListing = {
      portal: 'immoscout24',
      externalId: '987',
      url: 'https://example.test/987',
      title: 'Helle 3,5-Zimmer-Wohnung',
      address: 'Hauptstraße 5, 79098 Freiburg',
      zip: '79098',
      rooms: parseRooms('3,5'),
      m2: parseM2('68,5 m²'),
      warmRentEur: 1150,
    };
    expect(listing.rooms).toBe(3.5);
    expect(makeFingerprint(listing)).toBe('hauptstr5|79098|69|1150');
  });

  it('recognises PortalBlockedError', () => {
    expect(isPortalBlockedError(new PortalBlockedError('immonet', 'block page'))).toBe(true);
  });
});
