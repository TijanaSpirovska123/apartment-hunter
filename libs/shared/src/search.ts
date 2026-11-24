import type { Portal } from './portal.js';

/** How often a search is crawled (F1.4, F2.1). Never more often than every 4 min. */
export const CHECK_INTERVALS = ['4min', 'hourly', 'daily'] as const;

export type CheckInterval = (typeof CHECK_INTERVALS)[number];

/**
 * Portals the scheduler crawls (decision in docs/connector-report.md, F0.4). Immowelt (incl. Immonet)
 * answers with HTTP 403 and is read through its alert e-mails instead (F2.5), so it is never crawled.
 */
export const CRAWL_PORTALS = [
  'immoscout24',
  'kleinanzeigen',
  'wggesucht',
  'immosuchmaschine',
] as const satisfies readonly Portal[];

export function isCrawlPortal(portal: string): portal is (typeof CRAWL_PORTALS)[number] {
  return (CRAWL_PORTALS as readonly string[]).includes(portal);
}

/** The site each portal's search URLs must be on (the host itself or a subdomain). */
export const PORTAL_HOSTS: Record<Portal, string> = {
  immoscout24: 'immobilienscout24.de',
  immowelt: 'immowelt.de',
  immonet: 'immonet.de',
  kleinanzeigen: 'kleinanzeigen.de',
  wggesucht: 'wg-gesucht.de',
  immosuchmaschine: 'immosuchmaschine.de',
};

/** True when `url` is an http(s) URL on the portal's own site. */
export function isPortalSearchUrl(portal: Portal, url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = PORTAL_HOSTS[portal];
  return (
    (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
    (parsed.hostname === host || parsed.hostname.endsWith(`.${host}`))
  );
}

/**
 * F1.6: the search URLs a new user starts with, per crawled portal: the Freiburg region (Freiburg,
 * Denzlingen, Emmendingen, Gundelfingen, Waldkirch, Glottertal, Gottenheim). A radius URL where the portal
 * has one, otherwise one URL per town or district. They only decide what is read from the portal; each
 * search's own area, rent, rooms and m² decide what is notified. Editable on the Portals page.
 */
export const DEFAULT_PORTAL_URLS: Record<(typeof CRAWL_PORTALS)[number], readonly string[]> = {
  immoscout24: ['https://www.immobilienscout24.de/Suche/radius/wohnung-mieten?geocoordinates=47.99591;7.85222;20.0'],
  // r20 = 20 km around Freiburg, which reaches Emmendingen and Waldkirch.
  kleinanzeigen: ['https://www.kleinanzeigen.de/s-wohnung-mieten/freiburg/c203l9364r20'],
  // No radius search on WG-Gesucht: one URL per town.
  wggesucht: ['https://www.wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html'],
  // City of Freiburg, district Emmendingen (Denzlingen, Emmendingen, Waldkirch), district Breisgau-Hochschwarzwald
  // (Gundelfingen, Glottertal, Gottenheim).
  immosuchmaschine: [
    'https://www.immosuchmaschine.de/k/freiburg-im-breisgau/wohnung-mieten',
    'https://www.immosuchmaschine.de/k/emmendingen/wohnung-mieten',
    'https://www.immosuchmaschine.de/k/breisgau-hochschwarzwald/wohnung-mieten',
  ],
};

/** At most this many search URLs per portal and user. */
export const MAX_PORTAL_URLS = 10;
