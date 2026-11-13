import {
  makeFingerprint,
  parseEuro,
  PortalBlockedError,
  type NormalizedListing,
  type PortalConnector,
} from '@apartment-hunter/shared';

// Proves the worker can consume the connector contract from libs/shared (no real connector yet).
class FakeConnector implements PortalConnector {
  readonly portal = 'wggesucht' as const;
  readonly autoApplySupported = true;

  constructor(private readonly blocked: boolean) {}

  async search({ searchUrl }: { searchUrl: string }): Promise<NormalizedListing[]> {
    if (this.blocked) throw new PortalBlockedError(this.portal, 'captcha');
    return [
      {
        portal: this.portal,
        externalId: '123',
        url: searchUrl,
        title: '2-Zimmer-Wohnung',
        zip: '79098',
        m2: 50,
        warmRentEur: parseEuro('890 €'),
      },
    ];
  }
}

describe('shared connector contract (worker)', () => {
  it('returns normalized listings', async () => {
    const [listing] = await new FakeConnector(false).search({ searchUrl: 'https://example.test' });
    expect(listing.warmRentEur).toBe(890);
    expect(makeFingerprint(listing)).toBe('|79098|50|890');
  });

  it('surfaces PortalBlockedError across the package boundary', async () => {
    await expect(new FakeConnector(true).search({ searchUrl: 'x' })).rejects.toBeInstanceOf(
      PortalBlockedError,
    );
  });
});
