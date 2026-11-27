import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { NotificationsService } from './notifications.service';

/** One kept flat (F6.2). */
export interface Favorite {
  listingId: string;
  title: string;
  portal: string;
  url: string;
  imageUrl: string | null;
  warmRentEur: number | null;
  coldRentEur: number | null;
  m2: number | null;
  rooms: number | null;
  zip: string | null;
  city: string | null;
  favoritedAt: string;
  searchNames: string[];
  /** draft | queued | sending | sent | failed | needs_user, or null when not applied yet. */
  applicationStatus: string | null;
  /** The portal no longer lists it. */
  gone: boolean;
}

/** F6.2: ★ in the bell and the Favorites page. */
@Injectable({ providedIn: 'root' })
export class FavoritesService {
  private readonly http = inject(HttpClient);
  private readonly bell = inject(NotificationsService);

  list(): Promise<Favorite[]> {
    return firstValueFrom(this.http.get<Favorite[]>('/api/favorites'));
  }

  /** Stars the flat; the server also takes it out of the bell. */
  async add(listingId: string): Promise<Favorite> {
    const saved = await firstValueFrom(this.http.post<Favorite>('/api/favorites', { listingId }));
    await this.bell.refreshCount();
    return saved;
  }

  remove(listingId: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/favorites/${listingId}`));
  }
}
