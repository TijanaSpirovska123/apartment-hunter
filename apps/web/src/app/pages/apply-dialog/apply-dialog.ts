import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal, type OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { ApplicationsService, MAX_MESSAGE_CHARS, type Application, type SendingSettings } from '../../core/applications.service';
import { DOCUMENT_KINDS, ProfileService, type StoredDocument } from '../../core/profile.service';
import { PORTAL_OPTIONS } from '../../core/searches.service';

export interface ApplyDialogData {
  listingId: string;
  title: string;
}

/** What the dialog reports back: the saved draft, `discarded`, or undefined when just closed. */
export type ApplyDialogResult = Application | 'discarded' | undefined;

const KIND_LABELS = new Map<string, string>(DOCUMENT_KINDS.map((k) => [k.value, k.label]));

/**
 * F4.1: the application draft for one flat. The message is written from your Profile with the German
 * template; edit it and pick the documents. F4.2: Send queues it and the worker sends it.
 */
@Component({
  selector: 'app-apply-dialog',
  imports: [
    DatePipe,
    FormsModule,
    RouterLink,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  templateUrl: './apply-dialog.html',
  styleUrl: './apply-dialog.scss',
})
export class ApplyDialog implements OnInit {
  protected readonly data = inject<ApplyDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<ApplyDialog, ApplyDialogResult>>(MatDialogRef);
  private readonly api = inject(ApplicationsService);
  private readonly profile = inject(ProfileService);
  private readonly snack = inject(MatSnackBar);

  protected readonly max = MAX_MESSAGE_CHARS;
  protected readonly application = signal<Application | null>(null);
  protected readonly documents = signal<StoredDocument[]>([]);
  protected readonly message = signal('');
  protected readonly chosen = signal<ReadonlySet<string>>(new Set());
  protected readonly busy = signal(true);
  protected readonly sending = signal<SendingSettings | null>(null);
  protected readonly isDraft = computed(() => this.application()?.status === 'draft');
  protected readonly tooLong = computed(() => this.message().length > MAX_MESSAGE_CHARS);
  protected readonly empty = computed(() => this.message().trim().length === 0);
  protected readonly byHand = computed(() => this.isDraft() && !!this.application()?.sendByHand);
  protected readonly portalLabel = computed(() => {
    const portal = this.application()?.portal ?? '';
    const option = PORTAL_OPTIONS.find((p) => p.value === portal);
    return option?.sendOn ?? option?.label ?? portal;
  });

  async ngOnInit(): Promise<void> {
    try {
      const [application, documents, sending] = await Promise.all([
        this.api.draft(this.data.listingId),
        this.profile.documents(),
        this.api.sending().catch(() => null),
      ]);
      this.documents.set(documents);
      this.sending.set(sending);
      this.show(application);
    } catch {
      this.toast('Could not prepare the application.');
      this.ref.close();
    } finally {
      this.busy.set(false);
    }
  }

  protected kindLabel(kind: string): string {
    return KIND_LABELS.get(kind) ?? kind;
  }

  protected toggle(id: string, checked: boolean): void {
    const next = new Set(this.chosen());
    if (checked) next.add(id);
    else next.delete(id);
    this.chosen.set(next);
  }

  async save(): Promise<void> {
    const app = this.application();
    if (!app || this.tooLong() || this.empty()) return;
    await this.run(async () => {
      const saved = await this.api.save(app.id, this.message(), [...this.chosen()]);
      this.toast('Draft saved.');
      this.ref.close(saved);
    });
  }

  /** F4.2: saves the text and documents and queues it; the worker sends it within about a minute. */
  async send(): Promise<void> {
    const app = this.application();
    if (!app || app.sendBlockedReason || this.tooLong() || this.empty()) return;
    await this.run(async () => {
      const queued = await this.api.send(app.id, this.message(), [...this.chosen()]);
      this.toast(this.sending()?.paused ? 'Queued. Sending is paused, so it waits until you switch it back on.' : 'Queued. It is sent within about a minute.');
      this.ref.close(queued);
    });
  }

  /**
   * F4.4 (ImmoScout24 and portals without a sender): copies the message and opens the listing on the
   * portal. Both happen right away, inside the click, so the browser allows the clipboard and the new
   * tab; the edits are saved after that.
   */
  async copyAndOpen(): Promise<void> {
    const app = this.application();
    if (!app || this.tooLong() || this.empty()) return;
    const copied = navigator.clipboard
      ? navigator.clipboard.writeText(this.message())
      : Promise.reject(new Error('No clipboard (page not on https or localhost)'));
    window.open(app.listingUrl, '_blank', 'noopener');
    try {
      await copied;
      this.toast(`Message copied. Paste it into the contact form on ${this.portalLabel()}, send it, then press "Mark as sent".`);
    } catch {
      this.toast('Could not copy the message: select it in the box and copy it yourself.');
    }
    await this.run(async () => this.show(await this.api.save(app.id, this.message(), [...this.chosen()])));
  }

  /** F4.4: you sent it on the portal yourself; records it as sent. */
  async markSent(): Promise<void> {
    const app = this.application();
    if (!app || this.tooLong() || this.empty()) return;
    await this.run(async () => {
      const sent = await this.api.markSent(app.id, this.message(), [...this.chosen()]);
      this.toast('Marked as sent.');
      this.ref.close(sent);
    });
  }

  /** Back to draft while it still waits in the queue. */
  async cancel(): Promise<void> {
    const app = this.application();
    if (!app) return;
    await this.run(async () => this.show(await this.api.cancel(app.id)));
  }

  async regenerate(): Promise<void> {
    const app = this.application();
    if (!app) return;
    await this.run(async () => this.show(await this.api.regenerate(app.id, [...this.chosen()])));
  }

  async discard(): Promise<void> {
    const app = this.application();
    if (!app) return;
    await this.run(async () => {
      await this.api.discard(app.id);
      this.toast('Draft discarded.');
      this.ref.close('discarded');
    });
  }

  private show(application: Application): void {
    this.application.set(application);
    this.message.set(application.message);
    this.chosen.set(new Set(application.documentIds));
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    try {
      await action();
    } catch {
      this.toast('That did not work. Please try again.');
    } finally {
      this.busy.set(false);
    }
  }

  private toast(message: string): void {
    this.snack.open(message, 'OK', { duration: 4000 });
  }
}
