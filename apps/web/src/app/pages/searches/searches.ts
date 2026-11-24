import { DatePipe } from '@angular/common';
import { Component, inject, signal, type OnInit } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { RouterLink } from '@angular/router';
import { PortalUrlsService } from '../../core/portal-urls.service';
import {
  CHECK_INTERVAL_OPTIONS,
  PORTAL_OPTIONS,
  SearchesService,
  type Portal,
  type Search,
} from '../../core/searches.service';

/** All saved searches with their last crawl and match count (F1.4). */
@Component({
  selector: 'app-searches',
  imports: [
    DatePipe,
    RouterLink,
    MatCardModule,
    MatButtonModule,
    MatChipsModule,
    MatIconModule,
    MatProgressBarModule,
    MatSlideToggleModule,
  ],
  templateUrl: './searches.html',
  styleUrl: './searches.scss',
})
export class SearchesPage implements OnInit {
  private readonly api = inject(SearchesService);
  private readonly snack = inject(MatSnackBar);
  private readonly portalUrls = inject(PortalUrlsService);

  protected readonly searches = signal<Search[]>([]);
  protected readonly loading = signal(true);
  /** F1.6: URLs per crawled portal on the Portals page (Immowelt is not listed: never crawled). */
  protected readonly urlCounts = signal<Partial<Record<Portal, number>>>({});

  async ngOnInit(): Promise<void> {
    this.portalUrls.list().then(
      (lists) => this.urlCounts.set(Object.fromEntries(lists.map((l) => [l.portal, l.urls.length]))),
      () => undefined,
    );
    try {
      this.searches.set(await this.api.list());
    } catch {
      this.toast('Could not load the searches.');
    } finally {
      this.loading.set(false);
    }
  }

  async toggle(search: Search, active: boolean): Promise<void> {
    try {
      const saved = await this.api.setActive(search.id, active);
      this.replace(saved);
      this.toast(active ? `${saved.name} resumed.` : `${saved.name} paused.`);
    } catch {
      this.replace(search); // puts the toggle back
      this.toast('Could not change the search.');
    }
  }

  async remove(search: Search): Promise<void> {
    if (!confirm(`Delete the search “${search.name}”? This cannot be undone.`)) return;
    try {
      await this.api.remove(search.id);
      this.searches.update((all) => all.filter((s) => s.id !== search.id));
    } catch {
      this.toast('Could not delete the search.');
    }
  }

  protected portalLabel(portal: Portal): string {
    return PORTAL_OPTIONS.find((p) => p.value === portal)?.label ?? portal;
  }

  protected intervalLabel(search: Search): string {
    return CHECK_INTERVAL_OPTIONS.find((o) => o.value === search.checkInterval)?.label ?? search.checkInterval;
  }

  /**
   * Portals that would have nothing to crawl, as "WG-Gesucht, Kleinanzeigen" ('' when none): only a search
   * without a place (F1.7) can have them, when the Portals page has no extra URL either.
   */
  protected portalsWithoutUrl(search: Search): string {
    if (search.place) return '';
    const counts = this.urlCounts();
    return search.portals
      .filter((p) => counts[p] === 0)
      .map((p) => this.portalLabel(p))
      .join(', ');
  }

  /** "2–4 rooms · from 60 m² · up to 1,400 €" */
  protected filters(search: Search): string {
    const range = (lo: number | null, hi: number | null, unit: string) =>
      lo !== null && hi !== null
        ? `${fmt(lo)}–${fmt(hi)} ${unit}`
        : lo !== null
          ? `from ${fmt(lo)} ${unit}`
          : hi !== null
            ? `up to ${fmt(hi)} ${unit}`
            : null;
    return (
      [
        range(search.minRooms, search.maxRooms, 'rooms'),
        range(search.minM2, search.maxM2, 'm²'),
        range(search.minRentEur, search.maxRentEur, '€'),
      ]
        .filter(Boolean)
        .join(' · ') || 'No size or rent limits'
    );
  }

  private replace(search: Search): void {
    this.searches.update((all) => all.map((s) => (s.id === search.id ? { ...search } : s)));
  }

  private toast(message: string): void {
    this.snack.open(message, 'OK', { duration: 4000 });
  }
}

const fmt = (n: number) => n.toLocaleString('de-DE');
