/** Rental portals the app watches. Connector types follow in F0.2. */
export const PORTALS = [
  'immoscout24',
  'immowelt',
  'immonet',
  'kleinanzeigen',
  'wggesucht',
  // Phase 2b (owner's decision, 2026-11-24): smaller sites, one per feature.
  'immosuchmaschine',
  'ohnemakler',
  'vonovia',
  'immobilienmarkt1a',
] as const;

export type Portal = (typeof PORTALS)[number];

export function isPortal(value: string): value is Portal {
  return (PORTALS as readonly string[]).includes(value);
}
