import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal, type OnInit } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormArray, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  ASSIST_LANGUAGES,
  DOCUMENT_KINDS,
  MAX_OWN_MESSAGE_CHARS,
  MAX_PDF_BYTES,
  MESSAGE_SOFT_LIMIT,
  ProfileService,
  type AssistLanguage,
  type AssistMode,
  type DocumentKind,
  type Profile,
  type StoredDocument,
} from '../../core/profile.service';

@Component({
  selector: 'app-profile',
  imports: [
    ReactiveFormsModule,
    DatePipe,
    DecimalPipe,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatCheckboxModule,
    MatButtonModule,
    MatIconModule,
    MatListModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  templateUrl: './profile.html',
  styleUrl: './profile.scss',
})
export class ProfilePage implements OnInit {
  private readonly api = inject(ProfileService);
  private readonly snack = inject(MatSnackBar);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly kinds = DOCUMENT_KINDS;
  protected readonly documents = signal<StoredDocument[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly uploadKind = signal<DocumentKind>('schufa');

  // F4.7: own message with optional AI help.
  protected readonly languages = ASSIST_LANGUAGES;
  protected readonly softLimit = MESSAGE_SOFT_LIMIT;
  protected readonly maxOwn = MAX_OWN_MESSAGE_CHARS;
  protected readonly assistAvailable = signal(false);
  protected readonly assistLanguage = signal<AssistLanguage>('de');
  protected readonly assisting = signal<AssistMode | null>(null);
  /** The text before the last AI change, so it can be undone. */
  protected readonly beforeAssist = signal<string | null>(null);

  protected readonly form = this.fb.group({
    displayName: [''],
    householdSize: this.fb.control<number | null>(null, [Validators.min(1), Validators.max(20)]),
    occupation: [''],
    netIncomeEur: this.fb.control<number | null>(null, [Validators.min(0)]),
    moveInDate: [''],
    pets: [false],
    smoker: [false],
    aboutText: ['', [Validators.maxLength(5000)]],
    messageLanguage: this.fb.control<'de' | 'en'>('de'),
    ownMessage: ['', [Validators.maxLength(MAX_OWN_MESSAGE_CHARS)]],
  });

  private readonly ownMessageValue = toSignal(this.form.controls.ownMessage.valueChanges, { initialValue: '' });
  protected readonly ownLength = computed(() => this.ownMessageValue().length);

  protected readonly members: FormArray = this.fb.array<ReturnType<ProfilePage['memberGroup']>>([]);

  async ngOnInit(): Promise<void> {
    try {
      const [profile, documents] = await Promise.all([this.api.get(), this.api.documents()]);
      this.fill(profile);
      this.documents.set(documents);
      this.assistLanguage.set(profile.messageLanguage);
      // AI help is optional; a failed check only hides it.
      this.api.assistAvailable().then(
        (available) => this.assistAvailable.set(available),
        () => this.assistAvailable.set(false),
      );
    } catch {
      this.toast('Could not load the profile.');
    } finally {
      this.loading.set(false);
    }
  }

  protected addMember(): void {
    this.members.push(this.memberGroup('', ''));
  }

  protected removeMember(index: number): void {
    this.members.removeAt(index);
  }

  async save(): Promise<void> {
    if (this.form.invalid || this.members.invalid || this.busy()) return;
    const v = this.form.getRawValue();
    this.busy.set(true);
    try {
      await this.api.save({
        displayName: v.displayName || null,
        householdSize: v.householdSize ?? null,
        occupation: v.occupation || null,
        netIncomeEur: v.netIncomeEur ?? null,
        moveInDate: v.moveInDate || null,
        pets: v.pets,
        smoker: v.smoker,
        aboutText: v.aboutText || null,
        messageLanguage: v.messageLanguage,
        ownMessage: v.ownMessage.trim() || null,
      });
      this.fill(await this.api.saveMembers(this.members.getRawValue()));
      this.toast('Profile saved.');
    } catch {
      this.toast('Could not save. Check the fields and try again.');
    } finally {
      this.busy.set(false);
    }
  }

  async upload(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.type !== 'application/pdf') return this.toast('Only PDF files can be uploaded.');
    if (file.size > MAX_PDF_BYTES) return this.toast('The file is larger than 10 MB.');
    this.busy.set(true);
    try {
      const doc = await this.api.upload(this.uploadKind(), file);
      this.documents.update((docs) => [doc, ...docs]);
      this.toast(`${doc.filename} uploaded and encrypted.`);
    } catch (error) {
      const status = error instanceof HttpErrorResponse ? error.status : 0;
      this.toast(
        status === 413 ? 'The file is larger than 10 MB.' : status === 415 ? 'That file is not a PDF.' : 'Upload failed.',
      );
    } finally {
      this.busy.set(false);
    }
  }

  /** Puts `{title}` or `{town}` where the cursor is in the message box. */
  protected insertPlaceholder(box: HTMLTextAreaElement, placeholder: string): void {
    const control = this.form.controls.ownMessage;
    const text = control.value;
    const start = box.selectionStart ?? text.length;
    const end = box.selectionEnd ?? text.length;
    control.setValue(text.slice(0, start) + placeholder + text.slice(end));
    control.markAsDirty();
    box.focus();
    queueMicrotask(() => box.setSelectionRange(start + placeholder.length, start + placeholder.length));
  }

  async copyOwnMessage(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.form.controls.ownMessage.value);
      this.toast('Message copied.');
    } catch {
      this.toast('Could not copy. Select the text and copy it by hand.');
    }
  }

  /** F4.7: Claude corrects the text, or writes a message from the notes in the box, in the chosen language. */
  async assist(mode: AssistMode): Promise<void> {
    const control = this.form.controls.ownMessage;
    const text = control.value.trim();
    if (!text || this.assisting()) return;
    this.assisting.set(mode);
    try {
      const result = await this.api.assist(mode, text, this.assistLanguage());
      this.beforeAssist.set(control.value);
      control.setValue(result);
      control.markAsDirty();
      this.toast(mode === 'correct' ? 'Corrected. Check it, then press Save message.' : 'Written. Check it, then press Save message.');
    } catch (error) {
      const message = error instanceof HttpErrorResponse ? (error.error?.message as string | undefined) : undefined;
      this.toast(message ?? 'AI help failed. Try again in a minute.');
    } finally {
      this.assisting.set(null);
    }
  }

  protected undoAssist(): void {
    const before = this.beforeAssist();
    if (before === null) return;
    this.form.controls.ownMessage.setValue(before);
    this.form.controls.ownMessage.markAsDirty();
    this.beforeAssist.set(null);
  }

  protected downloadUrl(doc: StoredDocument): string {
    return this.api.downloadUrl(doc.id);
  }

  async remove(doc: StoredDocument): Promise<void> {
    if (!confirm(`Delete ${doc.filename}? This cannot be undone.`)) return;
    try {
      await this.api.remove(doc.id);
      this.documents.update((docs) => docs.filter((d) => d.id !== doc.id));
    } catch {
      this.toast('Could not delete the document.');
    }
  }

  protected kindLabel(kind: string): string {
    return this.kinds.find((k) => k.value === kind)?.label ?? kind;
  }

  private memberGroup(fullName: string, role: string) {
    return this.fb.group({
      fullName: [fullName, [Validators.required, Validators.maxLength(120)]],
      role: [role, [Validators.required, Validators.maxLength(60)]],
    });
  }

  private fill(profile: Profile): void {
    this.form.reset({
      displayName: profile.displayName ?? '',
      householdSize: profile.householdSize,
      occupation: profile.occupation ?? '',
      netIncomeEur: profile.netIncomeEur,
      moveInDate: profile.moveInDate ?? '',
      pets: profile.pets,
      smoker: profile.smoker,
      aboutText: profile.aboutText ?? '',
      messageLanguage: profile.messageLanguage,
      ownMessage: profile.ownMessage ?? '',
    });
    this.members.clear();
    for (const m of profile.members) this.members.push(this.memberGroup(m.fullName, m.role));
  }

  private toast(message: string): void {
    this.snack.open(message, 'OK', { duration: 4000 });
  }
}
