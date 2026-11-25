import { readFileSync } from 'node:fs';
import { isCrawlPortal, isPortalSearchUrl, type CRAWL_PORTALS } from '../search.js';
import { distanceKm, placesWithin, slugify, type LatLng } from './places.js';

type CrawlPortal = (typeof CRAWL_PORTALS)[number];

// F1.7: a search's own place and radius → the portal search URLs to read. Built here (pure, bundled data) except
// Kleinanzeigen's location id, which the worker looks up once per town on Kleinanzeigen itself.

/** A search's place: the town of a postcode area, its centre and the radius around it. */
export interface SearchArea extends LatLng {
  /** Town name, e.g. "Freiburg im Breisgau" (Kleinanzeigen is looked up by it). */
  name: string;
  radiusKm: number;
}

/** Radii offered in the search form. */
export const SEARCH_RADII_KM = [5, 10, 15, 20, 30, 50] as const;

/** Kleinanzeigen only knows these radii; a search's radius is rounded up to the next one. */
export const KLEINANZEIGEN_RADII_KM = [5, 10, 20, 30, 50, 100, 150, 200] as const;

/** Upper bound of URLs per portal and search, so a big radius does not mean dozens of requests. */
export const MAX_SOURCE_URLS = { wggesucht: 5, immosuchmaschine: 8 } as const;

const dataUrl = (file: string) => new URL(`../../data/${file}`, import.meta.url);
let wgCache: { name: string; id: number; lat: number; lng: number }[] | null = null;
let ismCache: Record<string, string[]> | null = null;
let omCache: { path: string; lat: number; lng: number }[] | null = null;

function wgCities() {
  wgCache ??= (
    JSON.parse(readFileSync(dataUrl('wg-cities.json'), 'utf8')) as { cities: [string, number, number, number][] }
  ).cities.map(([name, id, lat, lng]) => ({ name, id, lat, lng }));
  return wgCache;
}

function ismDistricts() {
  ismCache ??= (JSON.parse(readFileSync(dataUrl('ism-districts.json'), 'utf8')) as { districts: Record<string, string[]> })
    .districts;
  return ismCache;
}

function omTowns() {
  omCache ??= (JSON.parse(readFileSync(dataUrl('om-towns.json'), 'utf8')) as { towns: [string, number, number][] }).towns.map(
    ([path, lat, lng]) => ({ path, lat, lng }),
  );
  return omCache;
}

/** ImmoScout24 radius search (read through its mobile API by the connector). */
export function immoscout24Url(area: SearchArea): string {
  return (
    'https://www.immobilienscout24.de/Suche/radius/wohnung-mieten?geocoordinates=' +
    `${area.lat.toFixed(5)};${area.lng.toFixed(5)};${area.radiusKm.toFixed(1)}`
  );
}

export function kleinanzeigenRadius(radiusKm: number): number {
  return KLEINANZEIGEN_RADII_KM.find((r) => r >= radiusKm) ?? KLEINANZEIGEN_RADII_KM.at(-1)!;
}

/** Kleinanzeigen radius search around a location id (category 203 = flats to rent). */
export function kleinanzeigenUrl(area: SearchArea, locationId: number): string {
  return `https://www.kleinanzeigen.de/s-wohnung-mieten/${slugify(area.name)}/c203l${locationId}r${kleinanzeigenRadius(area.radiusKm)}`;
}

/** WG-Gesucht has no radius search: one URL per WG-Gesucht town inside the radius, nearest first. */
export function wgGesuchtUrls(area: SearchArea): string[] {
  return wgCities()
    .map((c) => ({ ...c, km: distanceKm(area, c) }))
    .filter((c) => c.km <= area.radiusKm)
    .sort((a, b) => a.km - b.km)
    .slice(0, MAX_SOURCE_URLS.wggesucht)
    .map((c) => `https://www.wg-gesucht.de/wohnungen-in-${c.name.replace(/ /g, '-')}.${c.id}.2.1.0.html`);
}

/** immosuchmaschine.de lists flats per district: every district the radius touches, nearest first. */
export function immosuchmaschineUrls(area: SearchArea): string[] {
  const map = ismDistricts();
  const slugs: string[] = [];
  for (const p of placesWithin(area, area.radiusKm)) {
    for (const s of map[p.district] ?? []) if (!slugs.includes(s)) slugs.push(s);
    if (slugs.length >= MAX_SOURCE_URLS.immosuchmaschine) break;
  }
  return slugs
    .slice(0, MAX_SOURCE_URLS.immosuchmaschine)
    .map((s) => `https://www.immosuchmaschine.de/k/${s}/wohnung-mieten`);
}

/** ohne-makler.net only knows these radii around a town. */
export const OHNEMAKLER_RADII_KM = [10, 25, 50, 100] as const;

/**
 * ohne-makler.net has a page per town (`/immobilien/wohnung-mieten/<state>/<town>/`) with a radius and a "newest
 * first" sort. One URL: the nearest of its towns inside the search's radius, with the smallest radius of the site
 * that still covers the whole search circle (search radius + distance to that town; at most 100 km). Flats
 * outside the search's own radius are dropped by the area filter.
 */
export function ohneMaklerUrls(area: SearchArea): string[] {
  const nearest = omTowns()
    .map((t) => ({ ...t, km: distanceKm(area, t) }))
    .filter((t) => t.km <= area.radiusKm)
    .sort((a, b) => a.km - b.km)[0];
  if (!nearest) return [];
  // A town centre within 3 km is the same spot (the place's centre is a postcode centre, not the town's).
  const needed = area.radiusKm + (nearest.km > 3 ? nearest.km : 0);
  const radius = OHNEMAKLER_RADII_KM.find((r) => r >= needed) ?? OHNEMAKLER_RADII_KM.at(-1)!;
  return [`https://www.ohne-makler.net/immobilien/wohnung-mieten/${nearest.path}/?sort=date_desc&radius=${radius}`];
}

/** Vonovia's radius slider goes up to 50 km. */
export const VONOVIA_MAX_RADIUS_KM = 50;

/**
 * Vonovia searches a radius around coordinates (`latitude`, `longitude`, `perimeter`; the town name is only shown
 * in its form), newest first ("date_asc" is its "neuste zuerst"). One URL per search.
 */
export function vonoviaUrls(area: SearchArea): string[] {
  const params = new URLSearchParams({
    rentType: 'miete',
    immoType: 'wohnung',
    city: area.name,
    latitude: area.lat.toFixed(5),
    longitude: area.lng.toFixed(5),
    perimeter: String(Math.min(Math.ceil(area.radiusKm), VONOVIA_MAX_RADIUS_KM)),
    orderBy: 'date_asc',
  });
  return [`https://www.vonovia.de/zuhause-finden/immobilien?${params}`];
}

/**
 * 1a-immobilienmarkt.de has a page per town (`/suchen/<town>/wohnung-mieten.html`, slug like "muenchen",
 * "freiburg-im-breisgau") that also shows a few flats nearby; no radius in the URL. One URL: the search's town.
 */
export function immobilienmarkt1aUrls(area: SearchArea): string[] {
  return [`https://www.1a-immobilienmarkt.de/suchen/${slugify(area.name)}/wohnung-mieten.html?sort_type=newest`];
}

/** Every URL that can be built without asking a portal, per portal. Kleinanzeigen needs its lookup first. */
export function sourceUrls(area: SearchArea): {
  immoscout24: string[];
  wggesucht: string[];
  immosuchmaschine: string[];
  ohnemakler: string[];
  vonovia: string[];
  immobilienmarkt1a: string[];
} {
  return {
    immoscout24: [immoscout24Url(area)],
    wggesucht: wgGesuchtUrls(area),
    immosuchmaschine: immosuchmaschineUrls(area),
    ohnemakler: ohneMaklerUrls(area),
    vonovia: vonoviaUrls(area),
    immobilienmarkt1a: immobilienmarkt1aUrls(area),
  };
}

/**
 * Picks the town itself from Kleinanzeigen's place suggestions (`{"_0": "Deutschland", "_9354": "Freiburg im
 * Breisgau - Baden-Württemberg", "_27960": "Altstadt - Freiburg im Breisgau", …}`): the entry named
 * "<town> - <state>", else the first real one. Null when there is none.
 */
export function pickKleinanzeigenLocation(suggestions: Record<string, unknown>, town: string): number | null {
  const entries = Object.entries(suggestions)
    .map(([key, label]) => ({ id: Number(key.replace(/^_/, '')), label: String(label) }))
    .filter((e) => Number.isInteger(e.id) && e.id > 0);
  const wanted = town.toLowerCase();
  const exact = entries.find((e) => e.label.toLowerCase().startsWith(`${wanted} - `));
  return (exact ?? entries[0])?.id ?? null;
}

/** The columns of a search that decide what it reads. */
export interface SearchSourceInput {
  portals: string[];
  city: string | null;
  centerLat: number | null;
  centerLng: number | null;
  radiusKm: number | null;
}

export interface SearchSource {
  portal: CrawlPortal;
  url: string;
  /** Built from the search's place (F1.7), or an extra URL from the Portals page (F1.6). */
  origin: 'place' | 'extra';
}

/** The search's place and radius, or null when it has none (older searches: extra URLs only). */
export function searchArea(s: SearchSourceInput): SearchArea | null {
  if (!s.city || s.centerLat === null || s.centerLng === null || !s.radiusKm) return null;
  return { name: s.city, lat: s.centerLat, lng: s.centerLng, radiusKm: s.radiusKm };
}

/**
 * Every URL a search reads: the ones built from its place for each ticked, crawled portal, then the owner's
 * extra URLs of those portals. Kleinanzeigen needs its location id (`kleinanzeigenIds`, by town name); a town
 * not looked up yet is returned in `lookups` instead, a town Kleinanzeigen does not know (null) is skipped.
 */
export function searchSources(
  s: SearchSourceInput,
  extras: { portal: string; url: string }[],
  kleinanzeigenIds: ReadonlyMap<string, number | null>,
): { sources: SearchSource[]; lookups: string[] } {
  const area = searchArea(s);
  const ticked = s.portals.filter(isCrawlPortal);
  const sources: SearchSource[] = [];
  const lookups: string[] = [];
  const add = (portal: CrawlPortal, url: string, origin: SearchSource['origin']) => {
    if (!sources.some((x) => x.portal === portal && x.url === url)) sources.push({ portal, url, origin });
  };
  if (area) {
    const built = sourceUrls(area);
    for (const portal of ticked) {
      if (portal === 'kleinanzeigen') {
        const id = kleinanzeigenIds.get(area.name);
        if (id === undefined) lookups.push(area.name);
        else if (id !== null) add(portal, kleinanzeigenUrl(area, id), 'place');
      } else {
        for (const url of built[portal]) add(portal, url, 'place');
      }
    }
  }
  for (const e of extras) {
    if (isCrawlPortal(e.portal) && ticked.includes(e.portal) && isPortalSearchUrl(e.portal, e.url)) add(e.portal, e.url, 'extra');
  }
  return { sources, lookups };
}
