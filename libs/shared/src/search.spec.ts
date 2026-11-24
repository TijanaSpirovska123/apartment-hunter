import { CHECK_INTERVALS, isPortalSearchUrl } from './search.js';

describe('search', () => {
  it('offers 4 min, hourly and daily, with 4 min first (the default)', () => {
    expect(CHECK_INTERVALS).toEqual(['4min', 'hourly', 'daily']);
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
    expect([...CRAWL_PORTALS]).toEqual(['immoscout24', 'kleinanzeigen', 'wggesucht', 'immosuchmaschine']);
    expect(isCrawlPortal('immowelt')).toBe(false);
    expect(isCrawlPortal('immonet')).toBe(false);
  });
});

describe('default portal URLs (F1.6)', () => {
  it('has valid URLs for every crawled portal', async () => {
    const { CRAWL_PORTALS, DEFAULT_PORTAL_URLS, MAX_PORTAL_URLS } = await import('./search.js');
    for (const portal of CRAWL_PORTALS) {
      const urls = DEFAULT_PORTAL_URLS[portal];
      expect(urls.length).toBeGreaterThan(0);
      expect(urls.length).toBeLessThanOrEqual(MAX_PORTAL_URLS);
      for (const url of urls) expect(isPortalSearchUrl(portal, url)).toBe(true);
    }
  });
});
