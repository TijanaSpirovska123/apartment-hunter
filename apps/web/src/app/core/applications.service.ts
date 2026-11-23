import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** Same limit as the API (MAX_MESSAGE_CHARS in libs/shared). */
export const MAX_MESSAGE_CHARS = 1200;

export interface Application {
  id: string;
  listingId: string;
  listingTitle: string;
  portal: string;
  /** manual | one_tap | auto */
  mode: string;
  /** draft | queued | sending | sent | failed | needs_user */
  status: string;
  message: string;
  documentIds: string[];
  createdAt: string;
  sentAt: string | null;
  error: string | null;
}

/** F4.1: application drafts; the message comes from the German template (no AI needed). */
@Injectable({ providedIn: 'root' })
export class ApplicationsService {
  private readonly http = inject(HttpClient);

  /** The flat's application; the API creates a draft with the template message if there is none. */
  draft(listingId: string): Promise<Application> {
    return firstValueFrom(this.http.post<Application>('/api/applications/draft', { listingId }));
  }

  save(id: string, message: string, documentIds: string[]): Promise<Application> {
    return firstValueFrom(this.http.put<Application>(`/api/applications/${id}`, { message, documentIds }));
  }

  /** The template again from the current profile, naming these documents. */
  regenerate(id: string, documentIds: string[]): Promise<Application> {
    return firstValueFrom(this.http.post<Application>(`/api/applications/${id}/regenerate`, { documentIds }));
  }

  discard(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/applications/${id}`));
  }
}
