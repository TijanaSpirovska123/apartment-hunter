import { CHECK_INTERVALS, isPortalSearchUrl } from './search.js';

describe('search', () => {
  it('offers 4 min, 10 min, hourly and daily, fastest first, 4 min the default', () => {
    expect(CHECK_INTERVALS).toEqual(['4min', '10min', 'hourly', 'daily']);
  });

  it.each([
    ['immoscout24', 'https://www.immobilienscout24.de/Suche/radius/wohnung-mieten?geocoordinates=47.99591;7.85222;20.0'],
    ['kleinanzeigen', 'https://www.kleinanzeigen.de/s-wohnung-mieten/freiburg/c203l9364r20'],
    ['wggesucht', 'https://www.wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html'],
    ['immowelt', 'https://immowelt.de/suche/freiburg/wohnungen/mieten'],
  ] as const)('accepts a %s search URL', (portal, url) => {
    expect(isPortalSearchUrl(portal, url)).toBe(true);
  });

  it.each([
    ['immoscout24', 'https://www.kleinanzeigen.de/s-wohnung-mieten/freiburg/c203l9364r20'],
    ['wggesucht', 'https://evil-wg-gesucht.de/x'],
    ['wggesucht', 'javascript:alert(1)//wg-gesucht.de'],
    ['kleinanzeigen', 'not a url'],
  ] as const)('rejects %s %s', (portal, url) => {
    expect(isPortalSearchUrl(portal, url)).toBe(false);
  });
});

describe('crawl portals', () => {
  it('crawls the three live portals and never Immowelt/Immonet (e-mail fallback)', async () => {
    const { CRAWL_PORTALS, isCrawlPortal } = await import('./search.js');
    expect([...CRAWL_PORTALS]).toEqual(['immoscout24', 'kleinanzeigen', 'wggesucht', 'immosuchmaschine', 'ohnemakler', 'vonovia', 'immobilienmarkt1a']);
    expect(isCrawlPortal('immowelt')).toBe(false);
    expect(isCrawlPortal('immonet')).toBe(false);
  });
});
