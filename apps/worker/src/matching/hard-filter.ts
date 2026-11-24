import { distanceKm, type LatLng } from '@apartment-hunter/shared/geo';
import { EXCLUSION_LABELS, type Exclusion } from '../ingest/exclusion.js';

/** The listing columns the hard filter reads. Numbers may be Prisma Decimals; unknown values are null. */
export interface FilterListing {
  zip: string | null;
  city: string | null;
  address: string | null;
  rooms: number | null;
  m2: number | null;
  coldRentEur: number | null;
  warmRentEur: number | null;
  exclusion: string | null;
  /** F1.7: where the flat is (its coordinates, else its postcode's or town's centre); null when unknown. */
  location: LatLng | null;
}

export interface FilterSearch {
  minRooms: number | null;
  maxRooms: number | null;
  minM2: number | null;
  maxM2: number | null;
  minRentEur: number | null;
  maxRentEur: number | null;
  areaZips: string[];
  areaPlaces: string[];
  /** F1.7: the search's place and radius; null for a search without one. */
  centre: LatLng | null;
  radiusKm: number | null;
}

const eur = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 0 })} €`;
const fmt = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 1 });

/** Lower case without accents, so "Bötzingen" in a search matches "Botzingen" on a card and vice versa. */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function rangeReason(label: string, value: number | null, min: number | null, max: number | null, show: (n: number) => string) {
  if (value == null) return null; // unknown never fails a filter: the LLM (F3.2) still sees the listing
  if (min != null && value < min) return `${label} ${show(value)} below ${show(min)}`;
  if (max != null && value > max) return `${label} ${show(value)} above ${show(max)}`;
  return null;
}

/**
 * Area check (F3.1): by postcode when the listing has one and the search lists postcodes, otherwise by
 * town name in the listing's city or address (WG-Gesucht cards have no postcode). Not by distance: many
 * listings have no coordinates. A listing with neither postcode nor town passes.
 */
function areaReason(l: FilterListing, s: FilterSearch): string | null {
  const radius = radiusReason(l, s);
  if (radius) return radius;
  if (l.zip && s.areaZips.length > 0) return s.areaZips.includes(l.zip) ? null : `postcode ${l.zip} outside the area`;
  const place = [l.city, l.address].filter(Boolean).join(' ');
  if (!place || s.areaPlaces.length === 0) return null;
  const where = fold(place);
  return s.areaPlaces.some((p) => where.includes(fold(p))) ? null : `${l.city ?? l.address} outside the area`;
}

/**
 * F1.7: a search with a place takes flats within its radius. A flat whose place is unknown passes, like any
 * unknown value. Towns or postcodes listed in the search narrow it further (areaReason).
 */
function radiusReason(l: FilterListing, s: FilterSearch): string | null {
  if (!s.centre || !s.radiusKm || !l.location) return null;
  const km = distanceKm(s.centre, l.location);
  if (km <= s.radiusKm) return null;
  const where = l.zip ? `${l.zip}${l.city ? ` ${l.city}` : ''}` : (l.city ?? l.address ?? 'the flat');
  return `${where} is ${Math.round(km)} km away (more than ${s.radiusKm} km)`;
}

/**
 * F3.1: the cheap, deterministic part of matching. Returns why the listing fails this search; an empty
 * list means it passes and goes on to scoring (F3.2). Rent is compared as warm rent, or cold rent when
 * the warm rent is unknown. Swap offers, short-term lets and wanted ads fail every search.
 */
export function hardFilter(l: FilterListing, s: FilterSearch): string[] {
  const reasons: (string | null)[] = [];
  if (l.exclusion) reasons.push(EXCLUSION_LABELS[l.exclusion as Exclusion] ?? l.exclusion);
  reasons.push(
    rangeReason('rent', l.warmRentEur ?? l.coldRentEur, s.minRentEur, s.maxRentEur, eur),
    rangeReason('rooms', l.rooms, s.minRooms, s.maxRooms, fmt),
    rangeReason('m²', l.m2, s.minM2, s.maxM2, fmt),
    areaReason(l, s),
  );
  return reasons.filter((r): r is string => r !== null);
}
