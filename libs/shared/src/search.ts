import type { Portal } from './portal.js';

/** How often a search is crawled (F1.4, F2.1), fastest first. Never more often than every 4 min. */
export const CHECK_INTERVALS = ['4min', '10min', 'hourly', 'daily'] as const;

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
  'ohnemakler',
  'vonovia',
  'immobilienmarkt1a',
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
  ohnemakler: 'ohne-makler.net',
  vonovia: 'vonovia.de',
  immobilienmarkt1a: '1a-immobilienmarkt.de',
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

/** At most this many extra search URLs per portal and user (Portals page, F1.6). */
export const MAX_PORTAL_URLS = 10;
