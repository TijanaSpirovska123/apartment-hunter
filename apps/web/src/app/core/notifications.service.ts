import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, effect, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { NavigationEnd, Router } from '@angular/router';
import { filter, firstValueFrom } from 'rxjs';
import { AuthService } from './auth.service';

/** match | portal_blocked | portal_ok (later needs_user). */
export type NotificationKind = 'match' | 'portal_blocked' | 'portal_ok' | (string & {});
export type NotificationAction = 'open' | 'apply' | 'skip';

export interface NotificationListing {
  listingId: string;
  portal: string;
  url: string;
  imageUrl: string | null;
  warmRentEur: number | null;
  coldRentEur: number | null;
  m2: number | null;
  rooms: number | null;
  zip: string | null;
  city: string | null;
}

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  createdAt: string;
  readAt: string | null;
  action: NotificationAction | null;
  searchName: string | null;
  /** Null when AI scoring is off. */
  score: number | null;
  listing: NotificationListing | null;
}

/** How often the bell asks for the unread count while the app is open. */
export const BELL_POLL_MS = 30_000;

const COUNT_PREFIX = /^\(\d+\) /;

/**
 * F3.3: the bell. Polls the unread count every 30 s while signed in and shows it in the browser tab title,
 * e.g. "(3) Apartment Hunter".
 */
@Injectable({ providedIn: 'root' })
export class NotificationsService {
  private readonly http = inject(HttpClient);
  private readonly title = inject(Title);
  private readonly auth = inject(AuthService);

  private readonly count = signal(0);
  /** Unread notifications of the signed-in user, as of the last poll or change. */
  readonly unread = this.count.asReadonly();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    effect(() => {
      if (this.auth.user()) this.start();
      else this.stop();
    });
    // The router sets each page's title on navigation; put the count back in front of it.
    inject(Router)
      .events.pipe(filter((e) => e instanceof NavigationEnd))
      .subscribe(() => this.applyTitle(this.unread()));
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  async refreshCount(): Promise<void> {
    try {
      const { unread } = await firstValueFrom(this.http.get<{ unread: number }>('/api/notifications/unread-count'));
      this.setUnread(unread);
    } catch {
      // Offline or signed out meanwhile: keep the last count; the next poll tries again.
    }
  }

  async list(): Promise<AppNotification[]> {
    const { items, unread } = await firstValueFrom(
      this.http.get<{ items: AppNotification[]; unread: number }>('/api/notifications'),
    );
    this.setUnread(unread);
    return items;
  }

  async setRead(id: string, read: boolean): Promise<AppNotification> {
    const saved = await firstValueFrom(this.http.patch<AppNotification>(`/api/notifications/${id}/read`, { read }));
    await this.refreshCount();
    return saved;
  }

  async markAllRead(): Promise<void> {
    await firstValueFrom(this.http.post<{ marked: number }>('/api/notifications/read-all', {}));
    this.setUnread(0);
  }

  async act(id: string, action: NotificationAction): Promise<AppNotification> {
    const saved = await firstValueFrom(this.http.post<AppNotification>(`/api/notifications/${id}/action`, { action }));
    await this.refreshCount();
    return saved;
  }

  /** F6.2 Delete: removes the entry from the bell. */
  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete<void>(`/api/notifications/${id}`));
    await this.refreshCount();
  }

  /** Updates the count and the tab title together. */
  setUnread(unread: number): void {
    this.count.set(unread);
    this.applyTitle(unread);
  }

  private start(): void {
    if (this.timer) return;
    void this.refreshCount();
    this.timer = setInterval(() => void this.refreshCount(), BELL_POLL_MS);
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.setUnread(0);
  }

  private applyTitle(unread: number): void {
    const base = this.title.getTitle().replace(COUNT_PREFIX, '');
    this.title.setTitle(unread > 0 ? `(${unread}) ${base}` : base);
  }
}
