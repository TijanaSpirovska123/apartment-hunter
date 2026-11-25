import { readFileSync } from 'node:fs';

// F1.7: German postcodes and towns with coordinates, bundled (libs/shared/data, built by scripts/build-geo.mjs from
// GeoNames, CC BY 4.0). Nothing is looked up on an outside service. Node only: the web app asks the API.

export interface LatLng {
  lat: number;
  lng: number;
}

/** A postcode area of a town, e.g. "79098 Freiburg im Breisgau". */
export interface Place extends LatLng {
  zip: string;
  name: string;
  district: string;
  /** "79098 Freiburg im Breisgau" */
  label: string;
}

interface PlacesFile {
  districts: string[];
  places: [string, string, number, number, number][];
}

const dataUrl = (file: string) => new URL(`../../data/${file}`, import.meta.url);

let cache: { places: Place[]; byZip: Map<string, Place[]>; byName: Map<string, Place[]> } | null = null;

function data() {
  if (cache) return cache;
  const file = JSON.parse(readFileSync(dataUrl('de-places.json'), 'utf8')) as PlacesFile;
  const places = file.places.map(([zip, name, d, lat, lng]) => ({
    zip,
    name,
    district: file.districts[d] ?? '',
    lat,
    lng,
    label: `${zip} ${name}`,
  }));
  const byZip = new Map<string, Place[]>();
  const byName = new Map<string, Place[]>();
  for (const p of places) {
    byZip.set(p.zip, [...(byZip.get(p.zip) ?? []), p]);
    const key = fold(p.name);
    byName.set(key, [...(byName.get(key) ?? []), p]);
  }
  cache = { places, byZip, byName };
  return cache;
}

/** Lower case, umlauts spelt out, everything else but letters and digits a single space. */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** "Freiburg im Breisgau" → "freiburg-im-breisgau" */
export const slugify = (text: string) => fold(text).replace(/ /g, '-');

const mean = (list: LatLng[]): LatLng => ({
  lat: list.reduce((s, p) => s + p.lat, 0) / list.length,
  lng: list.reduce((s, p) => s + p.lng, 0) / list.length,
});

/** Great-circle distance in km. */
export function distanceKm(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Places for the search form: a postcode prefix ("791") or the start of a town name ("frei"), towns whose
 * name starts with the text first. One row per postcode and town.
 */
export function searchPlaces(query: string, limit = 10): Place[] {
  const q = fold(query);
  if (q.length < 2) return [];
  const { places } = data();
  const seen = new Set<string>();
  const hits: { place: Place; rank: number }[] = [];
  for (const p of places) {
    const name = fold(p.name);
    const rank = /^\d+$/.test(q)
      ? p.zip.startsWith(q)
        ? 0
        : -1
      : name === q
        ? 0
        : name.startsWith(q)
          ? 1
          : `${p.zip} ${name}`.includes(q)
            ? 2
            : -1;
    if (rank < 0 || seen.has(p.label)) continue;
    seen.add(p.label);
    hits.push({ place: p, rank });
  }
  return hits
    .sort((a, b) => a.rank - b.rank || a.place.name.localeCompare(b.place.name, 'de') || a.place.zip.localeCompare(b.place.zip))
    .slice(0, limit)
    .map((h) => h.place);
}

/** Centre of a postcode area (mean of its towns), or null for an unknown postcode. */
export function zipCentre(zip: string): LatLng | null {
  const list = data().byZip.get(zip);
  return list ? mean(list) : null;
}

/** Centre of a town by name; with several towns of that name, the one with the most postcodes. */
export function townCentre(name: string): LatLng | null {
  const list = data().byName.get(fold(name));
  if (!list) return null;
  const groups = new Map<string, Place[]>();
  for (const p of list) groups.set(p.district, [...(groups.get(p.district) ?? []), p]);
  return mean([...groups.values()].sort((a, b) => b.length - a.length)[0] ?? list);
}

/** Every postcode area whose centre is within `radiusKm` of `centre`, nearest first. */
export function placesWithin(centre: LatLng, radiusKm: number): (Place & { km: number })[] {
  return data()
    .places.map((p) => ({ ...p, km: distanceKm(centre, p) }))
    .filter((p) => p.km <= radiusKm)
    .sort((a, b) => a.km - b.km);
}

/**
 * Where a listing is: its own coordinates, else its postcode's centre, else its town (city, then the first
 * known town name in the address). Null when none is known; the area check then lets it pass.
 */
export function locateListing(l: {
  lat?: number | null;
  lng?: number | null;
  zip?: string | null;
  city?: string | null;
  address?: string | null;
}): LatLng | null {
  if (typeof l.lat === 'number' && typeof l.lng === 'number' && (l.lat !== 0 || l.lng !== 0)) return { lat: l.lat, lng: l.lng };
  if (l.zip) {
    const c = zipCentre(l.zip);
    if (c) return c;
  }
  if (l.city) {
    const c = townCentre(l.city) ?? townCentre(l.city.split(/[,(/-]/)[0] ?? '');
    if (c) return c;
  }
  const zip = l.address?.match(/\b\d{5}\b/)?.[0];
  return zip ? zipCentre(zip) : null;
}

/** A town near a search's place, for the "only these towns" list. */
export interface NearbyTown {
  name: string;
  zips: string[];
  /** Distance of its nearest postcode area, rounded to whole km. */
  km: number;
}

/** F1.7: the towns with a postcode area inside the radius, nearest first, at most `limit`. */
export function townsWithin(centre: LatLng, radiusKm: number, limit = 150): NearbyTown[] {
  const towns = new Map<string, NearbyTown>();
  for (const p of placesWithin(centre, radiusKm)) {
    const town = towns.get(p.name);
    if (town) {
      if (!town.zips.includes(p.zip)) town.zips.push(p.zip);
    } else {
      towns.set(p.name, { name: p.name, zips: [p.zip], km: Math.round(p.km) });
    }
  }
  return [...towns.values()].slice(0, limit).map((t) => ({ ...t, zips: t.zips.sort() }));
}
