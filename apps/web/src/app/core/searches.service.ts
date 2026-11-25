import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type Portal = 'immoscout24' | 'immowelt' | 'immonet' | 'kleinanzeigen' | 'wggesucht' | 'immosuchmaschine' | 'ohnemakler' | 'vonovia' | 'immobilienmarkt1a';
export type CheckInterval = '4min' | '10min' | 'hourly' | 'daily';

export interface PortalOption {
  value: Portal;
  label: string;
  host: string;
  hint: string;
  /** False for sites without a login (no card on the Portals page). */
  account?: boolean;
  /** Where "Copy & open" sends the owner, when not the portal itself (aggregators link to the source site). */
  sendOn?: string;
}

/** Portals offered in the form. Immonet has merged into Immowelt, so it is not offered separately. */
export const PORTAL_OPTIONS: readonly PortalOption[] = [
  {
    value: 'immoscout24',
    label: 'ImmoScout24',
    host: 'immobilienscout24.de',
    hint: 'One radius (Umkreis) search URL covers the whole area. Sort by newest.',
  },
  {
    value: 'kleinanzeigen',
    label: 'Kleinanzeigen',
    host: 'kleinanzeigen.de',
    hint: 'One radius URL, e.g. …/s-wohnung-mieten/freiburg/c203l9364r20 (r20 = 20 km).',
  },
  {
    value: 'wggesucht',
    label: 'WG-Gesucht',
    host: 'wg-gesucht.de',
    hint: 'No radius search: one page per WG-Gesucht town inside the radius.',
  },
  {
    value: 'immosuchmaschine',
    label: 'immosuchmaschine.de',
    host: 'immosuchmaschine.de',
    hint: 'Collects flats from smaller sites (ohne-makler.net, wohnglück.de …), one page per district.',
    account: false,
    sendOn: "the flat's own site",
  },
  {
    value: 'ohnemakler',
    label: 'ohne-makler.net',
    host: 'ohne-makler.net',
    hint: 'Private landlords from all over Germany: one radius page around the nearest town it lists.',
    account: false,
  },
  {
    value: 'vonovia',
    label: 'Vonovia',
    host: 'vonovia.de',
    hint: "Germany's biggest landlord: one radius page around the search's place (up to 50 km).",
    account: false,
  },
  {
    value: 'immobilienmarkt1a',
    label: '1a-immobilienmarkt.de',
    host: '1a-immobilienmarkt.de',
    hint: "Agents and private landlords: the page of the search's town (with a few flats nearby); no radius.",
    account: false,
  },
  {
    value: 'immowelt',
    label: 'Immowelt (incl. Immonet)',
    host: 'immowelt.de',
    hint: 'Blocks the crawler; read through its e-mail alerts later (F2.5).',
  },
];

export const CHECK_INTERVAL_OPTIONS: readonly { value: CheckInterval; label: string }[] = [
  { value: '4min', label: 'Every ~4 minutes' },
  { value: '10min', label: 'Every ~10 minutes' },
  { value: 'hourly', label: 'Hourly' },
  { value: 'daily', label: 'Daily' },
];

/** F1.7: radii offered for a search's place. */
export const SEARCH_RADII_KM = [5, 10, 15, 20, 30, 50] as const;

/** A town of a postcode area, as GET /api/places returns it. */
export interface Place {
  zip: string;
  name: string;
  district: string;
  lat: number;
  lng: number;
  label: string;
}

/** A town inside a search's radius, for the "only these towns / postcodes" lists. */
export interface NearbyTown {
  name: string;
  zips: string[];
  km: number;
}

/** What a search stores of its place. */
export interface SearchPlace {
  zip: string;
  name: string;
  lat: number;
  lng: number;
}

/** F1.7: the pages a search would read. */
export interface SourcesPreview {
  sources: { portal: Portal; url: string; origin: 'place' | 'extra' }[];
  /** Portals whose URL is found on the first check (Kleinanzeigen looks the town up itself). */
  pending: Portal[];
}

export interface SearchInput {
  name: string;
  active: boolean;
  minRooms: number | null;
  maxRooms: number | null;
  minM2: number | null;
  maxM2: number | null;
  minRentEur: number | null;
  maxRentEur: number | null;
  areaPlaces: string[];
  areaZips: string[];
  description: string | null;
  portals: Portal[];
  /** F1.7: the portals are searched around it; flats further away than `radiusKm` are never notified. */
  place: SearchPlace | null;
  radiusKm: number | null;
  checkInterval: CheckInterval;
  autoApply: boolean;
  minScore: number;
}

export interface Search extends SearchInput {
  id: string;
  createdAt: string;
  lastCrawlAt: string | null;
  matchCount: number;
}

/** True when `url` is an http(s) URL on the portal's own site (the API checks the same). */
export function isPortalSearchUrl(portal: Portal, url: string): boolean {
  const host = PORTAL_OPTIONS.find((p) => p.value === portal)?.host ?? (portal === 'immonet' ? 'immonet.de' : '');
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && (u.hostname === host || u.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

@Injectable({ providedIn: 'root' })
export class SearchesService {
  private readonly http = inject(HttpClient);

  list(): Promise<Search[]> {
    return firstValueFrom(this.http.get<Search[]>('/api/searches'));
  }

  get(id: string): Promise<Search> {
    return firstValueFrom(this.http.get<Search>(`/api/searches/${encodeURIComponent(id)}`));
  }

  create(input: SearchInput): Promise<Search> {
    return firstValueFrom(this.http.post<Search>('/api/searches', input));
  }

  update(id: string, input: SearchInput): Promise<Search> {
    return firstValueFrom(this.http.put<Search>(`/api/searches/${encodeURIComponent(id)}`, input));
  }

  setActive(id: string, active: boolean): Promise<Search> {
    return firstValueFrom(this.http.patch<Search>(`/api/searches/${encodeURIComponent(id)}/active`, { active }));
  }

  /** F1.7: towns and postcodes for the place field. */
  places(query: string): Promise<Place[]> {
    return firstValueFrom(this.http.get<Place[]>('/api/places', { params: { q: query } }));
  }

  /** Towns (with their postcodes) inside the radius, nearest first. */
  nearbyTowns(place: SearchPlace, radiusKm: number): Promise<NearbyTown[]> {
    return firstValueFrom(
      this.http.get<NearbyTown[]>('/api/places/nearby', {
        params: { lat: place.lat, lng: place.lng, radiusKm },
      }),
    );
  }

  previewSources(portals: Portal[], place: SearchPlace, radiusKm: number): Promise<SourcesPreview> {
    return firstValueFrom(this.http.post<SourcesPreview>('/api/searches/preview-sources', { portals, place, radiusKm }));
  }

  remove(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/searches/${encodeURIComponent(id)}`));
  }
}
