import { DatePipe } from '@angular/common';
import { Component, inject, signal, type OnInit } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApplyDialog, type ApplyDialogData, type ApplyDialogResult } from '../apply-dialog/apply-dialog';
import { FavoritesService, type Favorite } from '../../core/favorites.service';
import { PORTAL_OPTIONS } from '../../core/searches.service';

const PORTAL_NAMES = new Map<string, string>(PORTAL_OPTIONS.map((p) => [p.value, p.label]));

/** What the application for a favorite looks like, in words. */
const APPLICATION_LABELS: Record<string, string> = {
  draft: 'Draft saved',
  queued: 'Waiting to send',
  sending: 'Sending',
  sent: 'Applied',
  failed: 'Sending failed',
  needs_user: 'Needs a look',
};

/** F6.2: the flats you starred in the bell (replaces Matches in the top bar). */
@Component({
  selector: 'app-favorites',
  imports: [DatePipe, MatButtonModule, MatIconModule, MatProgressBarModule, RouterLink],
  templateUrl: './favorites.html',
  styleUrl: './favorites.scss',
})
export class FavoritesPage implements OnInit {
  private readonly api = inject(FavoritesService);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);

  protected readonly items = signal<Favorite[]>([]);
  protected readonly loading = signal(true);

  async ngOnInit(): Promise<void> {
    await this.load();
    this.loading.set(false);
  }

  protected portalName(portal: string): string {
    return PORTAL_NAMES.get(portal) ?? portal;
  }

  /** German number format: 55,5 */
  protected de(v: number): string {
    return v.toLocaleString('de-DE', { maximumFractionDigits: 1 });
  }

  protected rent(f: Favorite): string | null {
    const fmt = (v: number) => `${v.toLocaleString('de-DE', { maximumFractionDigits: 0 })} €`;
    if (f.warmRentEur != null) return `${fmt(f.warmRentEur)} warm`;
    if (f.coldRentEur != null) return `${fmt(f.coldRentEur)} cold`;
    return null;
  }

  protected town(f: Favorite): string | null {
    return [f.zip, f.city].filter(Boolean).join(' ') || null;
  }

  protected applicationLabel(f: Favorite): string | null {
    return f.applicationStatus ? (APPLICATION_LABELS[f.applicationStatus] ?? f.applicationStatus) : null;
  }

  protected searches(f: Favorite): string {
    return f.searchNames.map((n) => `“${n}”`).join(', ');
  }

  protected openListing(f: Favorite): void {
    window.open(f.url, '_blank', 'noopener,noreferrer');
  }

  async apply(f: Favorite): Promise<void> {
    const ref = this.dialog.open<ApplyDialog, ApplyDialogData, ApplyDialogResult>(ApplyDialog, {
      data: { listingId: f.listingId, title: f.title },
      width: '720px',
      maxWidth: '95vw',
    });
    const result = await firstValueFrom(ref.afterClosed());
    if (result !== undefined) await this.load();
  }

  async remove(f: Favorite): Promise<void> {
    try {
      await this.api.remove(f.listingId);
      this.items.update((list) => list.filter((x) => x.listingId !== f.listingId));
    } catch {
      this.toast('Could not remove it from Favorites.');
    }
  }

  private async load(): Promise<void> {
    try {
      this.items.set(await this.api.list());
    } catch {
      this.toast('Could not load your favorites.');
    }
  }

  private toast(message: string): void {
    this.snack.open(message, 'OK', { duration: 4000 });
  }
}
