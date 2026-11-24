import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { Portal } from './searches.service';

/** At most this many URLs per portal (the API checks the same). */
export const MAX_PORTAL_URLS = 10;

/** F1.6: the search URLs the app reads on one portal; listed for every crawled portal only. */
export interface PortalUrls {
  portal: Portal;
  urls: string[];
  /** Built-in URLs for the Freiburg region. */
  defaults: string[];
}

@Injectable({ providedIn: 'root' })
export class PortalUrlsService {
  private readonly http = inject(HttpClient);

  list(): Promise<PortalUrls[]> {
    return firstValueFrom(this.http.get<PortalUrls[]>('/api/portal-urls'));
  }

  save(portal: Portal, urls: string[]): Promise<PortalUrls> {
    return firstValueFrom(this.http.put<PortalUrls>(`/api/portal-urls/${portal}`, { urls }));
  }

  /** Adds the default URLs that are missing; the owner's own stay. */
  addDefaults(portal: Portal): Promise<PortalUrls> {
    return firstValueFrom(this.http.post<PortalUrls>(`/api/portal-urls/${portal}/defaults`, {}));
  }
}
