import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type MatchStatus = 'new' | 'seen' | 'opened' | 'skipped' | 'draft' | 'applied' | 'filtered';

export interface MatchSearch {
  searchId: string;
  searchName: string;
  /** notify | skip | auto_apply | null (still being decided) */
  decision: string | null;
  score: number | null;
  reason: string | null;
}

/** One flat the user's searches checked (F3.5). */
export interface Match {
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
  firstSeenAt: string;
  score: number | null;
  status: MatchStatus;
  /** Open / Skip go through the flat's bell entry. Null for filtered-out flats. */
  notificationId: string | null;
  searches: MatchSearch[];
}

export const STATUS_LABELS: Record<MatchStatus, string> = {
  new: 'New',
  seen: 'Seen',
  opened: 'Opened',
  skipped: 'Skipped',
  draft: 'Draft saved',
  applied: 'Applied',
  filtered: 'Filtered out',
};

@Injectable({ providedIn: 'root' })
export class MatchesService {
  private readonly http = inject(HttpClient);

  list(searchId: string | null, includeFiltered: boolean): Promise<Match[]> {
    let params = new HttpParams();
    if (searchId) params = params.set('searchId', searchId);
    if (includeFiltered) params = params.set('all', 'true');
    return firstValueFrom(this.http.get<Match[]>('/api/matches', { params }));
  }
}
