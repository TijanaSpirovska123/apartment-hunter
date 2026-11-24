import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type Portal = 'immoscout24' | 'immowelt' | 'immonet' | 'kleinanzeigen' | 'wggesucht' | 'immosuchmaschine';
export type CheckInterval = '4min' | 'hourly' | 'daily';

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
    hint: 'No radius search: add one URL per town.',
  },
  {
    value: 'immosuchmaschine',
    label: 'immosuchmaschine.de',
    host: 'immosuchmaschine.de',
    hint: 'Collects flats from smaller sites (ohne-makler.net, wohnglück.de …). One URL per town, e.g. …/k/freiburg-im-breisgau/wohnung-mieten.',
    account: false,
    sendOn: "the flat's own site",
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
  { value: 'hourly', label: 'Hourly' },
  { value: 'daily', label: 'Daily' },
];

/** Towns around Freiburg the owner can pick; choosing one fills in its postcodes. */
export const AREA_TOWNS: readonly { name: string; zips: readonly string[] }[] = [
  {
    name: 'Freiburg im Breisgau',
    zips: ['79098', '79100', '79102', '79104', '79106', '79108', '79110', '79111', '79112', '79114', '79115', '79117'],
  },
  { name: 'Au', zips: ['79280'] },
  { name: 'Bad Krozingen', zips: ['79189'] },
  { name: 'Bötzingen', zips: ['79268'] },
  { name: 'Denzlingen', zips: ['79211'] },
  { name: 'Ebringen', zips: ['79285'] },
  { name: 'Ehrenkirchen', zips: ['79238'] },
  { name: 'Emmendingen', zips: ['79312'] },
  { name: 'Glottertal', zips: ['79286'] },
  { name: 'Gottenheim', zips: ['79288'] },
  { name: 'Gundelfingen', zips: ['79194'] },
  { name: 'Kirchzarten', zips: ['79199'] },
  { name: 'March', zips: ['79232'] },
  { name: 'Merzhausen', zips: ['79249'] },
  { name: 'Reute', zips: ['79276'] },
  { name: 'Schallstadt', zips: ['79227'] },
  { name: 'Stegen', zips: ['79252'] },
  { name: 'Teningen', zips: ['79331'] },
  { name: 'Umkirch', zips: ['79224'] },
  { name: 'Vörstetten', zips: ['79279'] },
  { name: 'Waldkirch', zips: ['79183'] },
];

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
  portalSearchUrls: Partial<Record<Portal, string[]>>;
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

  remove(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/searches/${encodeURIComponent(id)}`));
  }
}
