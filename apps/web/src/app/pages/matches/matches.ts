import { DatePipe } from '@angular/common';
import { Component, inject, signal, type OnInit } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApplyDialog, type ApplyDialogData, type ApplyDialogResult } from '../apply-dialog/apply-dialog';
import { MatchesService, STATUS_LABELS, type Match, type MatchStatus } from '../../core/matches.service';
import { NotificationsService, type NotificationAction } from '../../core/notifications.service';
import { PORTAL_OPTIONS, SearchesService, type Search } from '../../core/searches.service';

const PORTAL_NAMES = new Map<string, string>(PORTAL_OPTIONS.map((p) => [p.value, p.label]));
const NOTIFIED = ['notify', 'auto_apply'];

/** F3.5: every flat your searches found, newest first, with score, reason, portal and status. */
@Component({
  selector: 'app-matches',
  imports: [
    DatePipe,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
  ],
  templateUrl: './matches.html',
  styleUrl: './matches.scss',
})
export class MatchesPage implements OnInit {
  private readonly api = inject(MatchesService);
  private readonly bell = inject(NotificationsService);
  private readonly searchesApi = inject(SearchesService);
  private readonly snack = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly matches = signal<Match[]>([]);
  protected readonly searches = signal<Search[]>([]);
  protected readonly loading = signal(true);
  /** Null = all searches. Kept in the URL (?search=…&all=1) so a reload or link keeps the filter. */
  protected readonly searchId = signal<string | null>(null);
  protected readonly includeFiltered = signal(false);
  protected readonly statusLabels = STATUS_LABELS;

  async ngOnInit(): Promise<void> {
    const params = this.route.snapshot.queryParamMap;
    this.searchId.set(params.get('search'));
    this.includeFiltered.set(params.get('all') === '1');
    try {
      this.searches.set(await this.searchesApi.list());
    } catch {
      // The filter just stays at "All searches".
    }
    await this.load();
  }

  async setSearch(id: string | null): Promise<void> {
    this.searchId.set(id);
    await this.reload();
  }

  async setIncludeFiltered(value: boolean): Promise<void> {
    this.includeFiltered.set(value);
    await this.reload();
  }

  protected portalName(portal: string): string {
    return PORTAL_NAMES.get(portal) ?? portal;
  }

  protected de(v: number): string {
    return v.toLocaleString('de-DE', { maximumFractionDigits: 1 });
  }

  protected rent(m: Match): string | null {
    const fmt = (v: number) => `${v.toLocaleString('de-DE', { maximumFractionDigits: 0 })} €`;
    if (m.warmRentEur != null) return `${fmt(m.warmRentEur)} warm`;
    if (m.coldRentEur != null) return `${fmt(m.coldRentEur)} cold`;
    return null;
  }

  protected town(m: Match): string | null {
    return [m.zip, m.city].filter(Boolean).join(' ') || null;
  }

  protected notified(decision: string | null): boolean {
    return decision !== null && NOTIFIED.includes(decision);
  }

  protected statusIcon(status: MatchStatus): string {
    return {
      new: 'fiber_new',
      seen: 'visibility',
      opened: 'open_in_new',
      skipped: 'visibility_off',
      draft: 'edit_note',
      applied: 'send',
      filtered: 'filter_alt_off',
    }[status];
  }

  /** F4.1: the application draft (template message + documents) in a dialog. */
  async apply(m: Match): Promise<void> {
    const ref = this.dialog.open<ApplyDialog, ApplyDialogData, ApplyDialogResult>(ApplyDialog, {
      data: { listingId: m.listingId, title: m.title },
      width: '720px',
      maxWidth: '95vw',
    });
    const result = await firstValueFrom(ref.afterClosed());
    if (result === undefined) {
      if (m.status !== 'draft' && m.status !== 'applied') await this.load(); // opening it created the draft
      return;
    }
    if (result === 'discarded') {
      await this.load(); // back to its status before the draft
      return;
    }
    if (m.notificationId && m.status !== 'draft') await this.bell.act(m.notificationId, 'apply').catch(() => undefined);
    const status: MatchStatus = result.status === 'draft' ? 'draft' : 'applied';
    this.matches.update((list) => list.map((x) => (x.listingId === m.listingId ? { ...x, status } : x)));
  }

  /** Opens the flat on the portal and records it (also marks its bell entry read). */
  async open(m: Match): Promise<void> {
    window.open(m.url, '_blank', 'noopener,noreferrer');
    if (m.notificationId && m.status !== 'skipped' && m.status !== 'applied') await this.act(m, 'open', 'opened');
  }

  async skip(m: Match): Promise<void> {
    await this.act(m, 'skip', 'skipped');
  }

  private async act(m: Match, action: NotificationAction, status: MatchStatus): Promise<void> {
    if (!m.notificationId) return;
    try {
      await this.bell.act(m.notificationId, action);
      this.matches.update((list) => list.map((x) => (x.listingId === m.listingId ? { ...x, status } : x)));
    } catch {
      this.toast('Could not save that.');
    }
  }

  private async reload(): Promise<void> {
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { search: this.searchId(), all: this.includeFiltered() ? '1' : null },
      replaceUrl: true,
    });
    await this.load();
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.matches.set(await this.api.list(this.searchId(), this.includeFiltered()));
    } catch {
      this.toast('Could not load the matches.');
    } finally {
      this.loading.set(false);
    }
  }

  private toast(message: string): void {
    this.snack.open(message, 'OK', { duration: 4000 });
  }
}
