import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal, type OnDestroy, type OnInit } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { ApplicationsService, type ApplicationListItem } from '../../core/applications.service';
import { PORTAL_OPTIONS } from '../../core/searches.service';
import { ApplyDialog, type ApplyDialogData, type ApplyDialogResult } from '../apply-dialog/apply-dialog';

const PORTAL_NAMES = new Map<string, string>(PORTAL_OPTIONS.map((p) => [p.value, p.label]));

/** Status filter groups. */
export type StatusFilter = 'all' | 'draft' | 'waiting' | 'sent' | 'attention';
const GROUPS: Record<Exclude<StatusFilter, 'all'>, string[]> = {
  draft: ['draft'],
  waiting: ['queued', 'sending'],
  sent: ['sent'],
  attention: ['failed', 'needs_user'],
};

export const STATUS_TEXT: Record<string, { label: string; icon: string }> = {
  draft: { label: 'Draft', icon: 'edit_note' },
  queued: { label: 'Waiting to send', icon: 'schedule_send' },
  sending: { label: 'Sending…', icon: 'send' },
  sent: { label: 'Sent', icon: 'check_circle' },
  failed: { label: 'Failed', icon: 'error' },
  needs_user: { label: 'Needs you', icon: 'front_hand' },
};

export const MODE_TEXT: Record<string, string> = { manual: 'Sent by you', one_tap: 'One-tap', auto: 'Automatic' };

/** F4.6: every application with its message, documents, status and the send's screenshot; retry for failed ones. */
@Component({
  selector: 'app-applications',
  imports: [DatePipe, MatButtonModule, MatFormFieldModule, MatIconModule, MatProgressBarModule, MatSelectModule],
  templateUrl: './applications.html',
  styleUrl: './applications.scss',
})
export class ApplicationsPage implements OnInit, OnDestroy {
  private readonly api = inject(ApplicationsService);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);

  protected readonly applications = signal<ApplicationListItem[]>([]);
  protected readonly loading = signal(true);
  protected readonly filter = signal<StatusFilter>('all');
  /** Object URLs of screenshots the owner opened, by application id. */
  protected readonly screenshots = signal<Record<string, string>>({});
  protected readonly busy = signal<string | null>(null);
  protected readonly statusText = STATUS_TEXT;
  protected readonly modeText = MODE_TEXT;

  protected readonly shown = computed(() => {
    const f = this.filter();
    return f === 'all' ? this.applications() : this.applications().filter((a) => GROUPS[f].includes(a.status));
  });

  protected readonly counts = computed(() => {
    const list = this.applications();
    const count = (f: Exclude<StatusFilter, 'all'>) => list.filter((a) => GROUPS[f].includes(a.status)).length;
    return { all: list.length, draft: count('draft'), waiting: count('waiting'), sent: count('sent'), attention: count('attention') };
  });

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  ngOnDestroy(): void {
    for (const url of Object.values(this.screenshots())) URL.revokeObjectURL(url);
  }

  protected portalName(portal: string): string {
    return PORTAL_NAMES.get(portal) ?? portal;
  }

  protected rent(a: ApplicationListItem): string | null {
    const fmt = (v: number) => `${v.toLocaleString('de-DE', { maximumFractionDigits: 0 })} €`;
    if (a.warmRentEur != null) return `${fmt(a.warmRentEur)} warm`;
    if (a.coldRentEur != null) return `${fmt(a.coldRentEur)} cold`;
    return null;
  }

  protected town(a: ApplicationListItem): string | null {
    return [a.zip, a.city].filter(Boolean).join(' ') || null;
  }

  protected open(a: ApplicationListItem): void {
    window.open(a.listingUrl, '_blank', 'noopener,noreferrer');
  }

  /** Drafts (and waiting ones) open in the Apply dialog, as from the Matches page. */
  async edit(a: ApplicationListItem): Promise<void> {
    const ref = this.dialog.open<ApplyDialog, ApplyDialogData, ApplyDialogResult>(ApplyDialog, {
      data: { listingId: a.listingId, title: a.listingTitle },
      width: '720px',
      maxWidth: '95vw',
    });
    await firstValueFrom(ref.afterClosed());
    await this.load();
  }

  async retry(a: ApplicationListItem): Promise<void> {
    this.busy.set(a.id);
    try {
      await this.api.retry(a.id);
      this.toast('Queued again: the app sends it within about a minute.');
      await this.load();
    } catch (error) {
      const message = error instanceof HttpErrorResponse ? (error.error?.message as string | undefined) : undefined;
      this.toast(message ?? 'Could not queue it again.');
    } finally {
      this.busy.set(null);
    }
  }

  async toggleScreenshot(a: ApplicationListItem): Promise<void> {
    const current = this.screenshots()[a.id];
    if (current) {
      URL.revokeObjectURL(current);
      this.screenshots.update((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== a.id)));
      return;
    }
    try {
      const url = URL.createObjectURL(await this.api.screenshot(a.id));
      this.screenshots.update((all) => ({ ...all, [a.id]: url }));
    } catch {
      this.toast('Could not load the screenshot.');
    }
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.applications.set(await this.api.list());
    } catch {
      this.toast('Could not load the applications.');
    } finally {
      this.loading.set(false);
    }
  }

  private toast(message: string): void {
    this.snack.open(message, 'OK', { duration: 4000 });
  }
}
