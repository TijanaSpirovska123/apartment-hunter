import type { Portal } from './portal.js';

/** How often a search is crawled (F1.4, F2.1). Never more often than every 4 min. */
export const CHECK_INTERVALS = ['4min', 'hourly', 'daily'] as const;

export type CheckInterval = (typeof CHECK_INTERVALS)[number];

/** The site each portal's search URLs must be on (the host itself or a subdomain). */
export const PORTAL_HOSTS: Record<Portal, string> = {
  immoscout24: 'immobilienscout24.de',
  immowelt: 'immowelt.de',
  immonet: 'immonet.de',
  kleinanzeigen: 'kleinanzeigen.de',
  wggesucht: 'wg-gesucht.de',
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
