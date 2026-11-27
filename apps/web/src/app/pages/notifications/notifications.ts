import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal, type OnDestroy, type OnInit } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { ApplyDialog, type ApplyDialogData, type ApplyDialogResult } from '../apply-dialog/apply-dialog';
import { FavoritesService } from '../../core/favorites.service';
import { BELL_POLL_MS, NotificationsService, type AppNotification } from '../../core/notifications.service';
import { PORTAL_OPTIONS } from '../../core/searches.service';

const PORTAL_NAMES = new Map<string, string>(PORTAL_OPTIONS.map((p) => [p.value, p.label]));

/** F3.3: the list behind the bell, newest first. New flats with Open / Apply / ★ Favorite / Delete, and app alerts. */
@Component({
  selector: 'app-notifications',
  imports: [DatePipe, MatButtonModule, MatIconModule, MatProgressBarModule, MatTooltipModule],
  templateUrl: './notifications.html',
  styleUrl: './notifications.scss',
})
export class NotificationsPage implements OnInit, OnDestroy {
  private readonly api = inject(NotificationsService);
  private readonly snack = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly favorites = inject(FavoritesService);

  protected readonly items = signal<AppNotification[]>([]);
  protected readonly loading = signal(true);
  protected readonly unread = computed(() => this.items().filter((n) => !n.readAt).length);
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastCount = -1;

  async ngOnInit(): Promise<void> {
    await this.load();
    this.loading.set(false);
    // New ones appear without a reload: reload the list whenever the polled unread count changes.
    this.timer = setInterval(() => {
      const count = this.api.unread();
      if (count !== this.lastCount) void this.load();
    }, BELL_POLL_MS / 3);
  }

  ngOnDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  protected portalName(portal: string): string {
    return PORTAL_NAMES.get(portal) ?? portal;
  }

  /** German number format: 55,5 */
  protected de(v: number): string {
    return v.toLocaleString('de-DE', { maximumFractionDigits: 1 });
  }

  protected town(n: AppNotification): string | null {
    const l = n.listing;
    if (!l) return null;
    return [l.zip, l.city].filter(Boolean).join(' ') || null;
  }

  protected rent(n: AppNotification): string | null {
    const l = n.listing;
    if (!l) return null;
    const fmt = (v: number) => `${v.toLocaleString('de-DE', { maximumFractionDigits: 0 })} €`;
    if (l.warmRentEur != null) return `${fmt(l.warmRentEur)} warm`;
    if (l.coldRentEur != null) return `${fmt(l.coldRentEur)} cold`;
    return null;
  }

  protected icon(n: AppNotification): string {
    switch (n.kind) {
      case 'match':
        return 'home';
      case 'portal_blocked':
        return 'block';
      case 'portal_ok':
        return 'check_circle';
      default:
        return 'info';
    }
  }

  /** Clicking an entry (not a button) marks it read. */
  async open(n: AppNotification): Promise<void> {
    if (!n.readAt) await this.update(() => this.api.setRead(n.id, true));
  }

  async toggleRead(n: AppNotification, event: Event): Promise<void> {
    event.stopPropagation();
    await this.update(() => this.api.setRead(n.id, !n.readAt));
  }

  /** Opens the listing on the portal in a new tab and records the press. */
  async openListing(n: AppNotification, event: Event): Promise<void> {
    event.stopPropagation();
    if (n.listing) window.open(n.listing.url, '_blank', 'noopener,noreferrer');
    await this.update(() => this.api.act(n.id, 'open'));
  }

  /** F4.1: the application draft for this flat (template message + documents). */
  async apply(n: AppNotification, event: Event): Promise<void> {
    event.stopPropagation();
    if (!n.listing) return;
    const ref = this.dialog.open<ApplyDialog, ApplyDialogData, ApplyDialogResult>(ApplyDialog, {
      data: { listingId: n.listing.listingId, title: n.title },
      width: '720px',
      maxWidth: '95vw',
    });
    const result = await firstValueFrom(ref.afterClosed());
    if (result && result !== 'discarded' && n.action !== 'apply') await this.update(() => this.api.act(n.id, 'apply'));
  }

  /** F6.2: ★ keeps the flat on the Favorites page and takes it out of the bell. */
  async favorite(n: AppNotification, event: Event): Promise<void> {
    event.stopPropagation();
    if (!n.listing) return;
    try {
      await this.favorites.add(n.listing.listingId);
      this.drop(n);
      this.toast('Added to Favorites.');
    } catch {
      this.toast('Could not add it to Favorites.');
    }
  }

  /** F6.2: removes the entry from the bell for good. */
  async remove(n: AppNotification, event: Event): Promise<void> {
    event.stopPropagation();
    try {
      await this.api.remove(n.id);
      this.drop(n);
    } catch {
      this.toast('Could not delete it.');
    }
  }

  private drop(n: AppNotification): void {
    this.items.update((list) => list.filter((x) => x.id !== n.id && (!n.listing || x.listing?.listingId !== n.listing.listingId)));
    this.lastCount = this.api.unread();
  }

  async markAllRead(): Promise<void> {
    try {
      await this.api.markAllRead();
      const now = new Date().toISOString();
      this.items.update((list) => list.map((n) => (n.readAt ? n : { ...n, readAt: now })));
      this.lastCount = 0;
    } catch {
      this.toast('Could not mark them as read.');
    }
  }

  private async load(): Promise<void> {
    try {
      this.items.set(await this.api.list());
      this.lastCount = this.api.unread();
    } catch {
      this.toast('Could not load the notifications.');
    }
  }

  private async update(call: () => Promise<AppNotification>): Promise<void> {
    try {
      const saved = await call();
      this.items.update((list) => list.map((x) => (x.id === saved.id ? saved : x)));
      this.lastCount = this.api.unread();
    } catch {
      this.toast('Could not update the notification.');
    }
  }

  private toast(message: string): void {
    this.snack.open(message, 'OK', { duration: 4000 });
  }
}
