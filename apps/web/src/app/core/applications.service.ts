import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** Same limit as the API (MAX_MESSAGE_CHARS in libs/shared). */
export const MAX_MESSAGE_CHARS = 1200;

export interface Application {
  id: string;
  listingId: string;
  listingTitle: string;
  /** The listing on the portal. */
  listingUrl: string;
  portal: string;
  /** F4.4: no sender on this portal (ImmoScout24): copy, send on the portal yourself, then mark as sent. */
  sendByHand: boolean;
  /** manual | one_tap | auto */
  mode: string;
  /** draft | queued | sending | sent | failed | needs_user */
  status: string;
  message: string;
  documentIds: string[];
  createdAt: string;
  queuedAt: string | null;
  sentAt: string | null;
  error: string | null;
  /** Why Send is not possible right now (no sender for the portal yet, not logged in), or null. */
  sendBlockedReason: string | null;
}

/** F4.6: one row of the Applications page. */
export interface ApplicationListItem extends Application {
  city: string | null;
  zip: string | null;
  imageUrl: string | null;
  coldRentEur: number | null;
  warmRentEur: number | null;
  documents: { id: string; kind: string; filename: string }[];
  hasScreenshot: boolean;
  startedAt: string | null;
}

/** The kill switch (F4.2). */
export interface SendingSettings {
  paused: boolean;
  maxPerHour: number;
  /** Portals the app can send on so far. */
  portals: string[];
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

  /** F4.2: saves the final text and documents and queues it; the worker sends it within about a minute. */
  send(id: string, message: string, documentIds: string[]): Promise<Application> {
    return firstValueFrom(this.http.post<Application>(`/api/applications/${id}/send`, { message, documentIds }));
  }

  /** F4.4: sent by hand on the portal; records the final text and documents as sent. */
  markSent(id: string, message: string, documentIds: string[]): Promise<Application> {
    return firstValueFrom(this.http.post<Application>(`/api/applications/${id}/mark-sent`, { message, documentIds }));
  }

  /** Back to draft while it is still waiting in the queue. */
  cancel(id: string): Promise<Application> {
    return firstValueFrom(this.http.post<Application>(`/api/applications/${id}/cancel`, {}));
  }

  /** F4.6: all applications, newest first. */
  list(): Promise<ApplicationListItem[]> {
    return firstValueFrom(this.http.get<ApplicationListItem[]>('/api/applications'));
  }

  /** F4.6: the send's screenshot as a Blob (shown through an object URL; never a public link). */
  screenshot(id: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`/api/applications/${id}/screenshot`, { responseType: 'blob' }));
  }

  /** F4.6: queues a failed application again. */
  retry(id: string): Promise<Application> {
    return firstValueFrom(this.http.post<Application>(`/api/applications/${id}/retry`, {}));
  }

  sending(): Promise<SendingSettings> {
    return firstValueFrom(this.http.get<SendingSettings>('/api/sending'));
  }

  setPaused(paused: boolean): Promise<SendingSettings> {
    return firstValueFrom(this.http.put<SendingSettings>('/api/sending', { paused }));
  }

  discard(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/applications/${id}`));
  }
}
