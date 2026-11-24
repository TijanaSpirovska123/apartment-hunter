import { DatePipe } from '@angular/common';
import { Component, inject, signal, type OnInit } from '@angular/core';
import {
  FormControl,
  FormGroup,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
  type ValidatorFn,
} from '@angular/forms';
import { TextFieldModule } from '@angular/cdk/text-field';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ApplicationsService, type SendingSettings } from '../../core/applications.service';
import {
  PortalAccountsService,
  type PortalAccount,
  type PortalAccountStatus,
} from '../../core/portal-accounts.service';
import { MAX_PORTAL_URLS, PortalUrlsService, type PortalUrls } from '../../core/portal-urls.service';
import { isPortalSearchUrl, PORTAL_OPTIONS, type Portal } from '../../core/searches.service';

type AccountForm = FormGroup<{ username: FormControl<string>; password: FormControl<string> }>;

/** One URL per line; blank lines and repeats are dropped. */
export function urlLines(text: string): string[] {
  return [...new Set(text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))];
}

const urlListValidator =
  (portal: Portal): ValidatorFn =>
  (c) => {
    const lines = urlLines(c.value ?? '');
    if (lines.length > MAX_PORTAL_URLS) return { tooMany: true };
    const bad = lines.filter((l) => !isPortalSearchUrl(portal, l));
    return bad.length ? { wrongSite: bad.length } : null;
  };

const STATUS_LABELS: Record<PortalAccountStatus | 'none', string> = {
  ok: 'Logged in',
  needs_login: 'Needs login',
  blocked: 'Blocked',
  none: 'Not saved',
};

/**
 * Portals: the search URLs the app reads on each portal (F1.6) and the owner's logins (F1.5), created by hand
 * on each portal.
 */
@Component({
  selector: 'app-portals',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    TextFieldModule,
    MatCardModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSlideToggleModule,
  ],
  templateUrl: './portals.html',
  styleUrl: './portals.scss',
})
export class PortalsPage implements OnInit {
  private readonly api = inject(PortalAccountsService);
  private readonly snack = inject(MatSnackBar);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly applications = inject(ApplicationsService);
  private readonly portalUrls = inject(PortalUrlsService);

  protected readonly portals = PORTAL_OPTIONS;
  protected readonly maxUrls = MAX_PORTAL_URLS;
  /** F1.6: only crawled portals have a URL list. */
  protected readonly urls = signal<Partial<Record<Portal, PortalUrls>>>({});
  protected readonly urlForms = Object.fromEntries(
    PORTAL_OPTIONS.map((p) => [p.value, new FormControl('', { nonNullable: true, validators: [urlListValidator(p.value)] })]),
  ) as Record<Portal, FormControl<string>>;
  protected readonly accounts = signal<Partial<Record<Portal, PortalAccount>>>({});
  protected readonly loading = signal(true);
  protected readonly busy = signal<Portal | null>(null);
  /** F4.2: the kill switch for sending applications. */
  protected readonly sending = signal<SendingSettings | null>(null);

  protected readonly forms = Object.fromEntries(
    PORTAL_OPTIONS.map((p) => [
      p.value,
      this.fb.group({
        username: ['', [Validators.required, Validators.maxLength(254)]],
        password: ['', [Validators.maxLength(256)]],
      }),
    ]),
  ) as Record<Portal, AccountForm>;

  async ngOnInit(): Promise<void> {
    this.applications.sending().then((s) => this.sending.set(s), () => undefined);
    this.portalUrls.list().then(
      (lists) => lists.forEach((l) => this.setUrls(l)),
      () => this.toast('Could not load the search URLs.'),
    );
    try {
      for (const account of await this.api.list()) this.set(account);
    } catch {
      this.toast('Could not load the portal accounts.');
    } finally {
      this.loading.set(false);
    }
  }

  /** Switches sending applications on or off for the whole app. */
  async setSendingOn(on: boolean): Promise<void> {
    try {
      this.sending.set(await this.applications.setPaused(!on));
      this.toast(on ? 'Sending applications is on.' : 'Sending is paused: queued applications wait until you switch it on.');
    } catch {
      this.sending.update((s) => (s ? { ...s } : s)); // puts the toggle back
      this.toast('Could not change it.');
    }
  }

  /** Saves the portal's URL list as typed (one per line). */
  async saveUrls(portal: Portal): Promise<void> {
    const control = this.urlForms[portal];
    if (control.invalid || this.busy()) return control.markAsTouched();
    this.busy.set(portal);
    try {
      const saved = await this.portalUrls.save(portal, urlLines(control.value));
      this.setUrls(saved);
      this.toast(saved.urls.length ? 'Search URLs saved. New ones start with a quiet first check.' : 'No URLs left: nothing is read on this portal.');
    } catch {
      this.toast('Could not save the URLs.');
    } finally {
      this.busy.set(null);
    }
  }

  /** Adds the built-in URLs that are missing. */
  async addDefaults(portal: Portal): Promise<void> {
    if (this.busy()) return;
    this.busy.set(portal);
    try {
      this.setUrls(await this.portalUrls.addDefaults(portal));
      this.toast('Default URLs added.');
    } catch {
      this.toast('Could not add the default URLs.');
    } finally {
      this.busy.set(null);
    }
  }

  protected missingDefaults(portal: Portal): number {
    const list = this.urls()[portal];
    return list ? list.defaults.filter((d) => !list.urls.includes(d)).length : 0;
  }

  protected status(portal: Portal): PortalAccountStatus | 'none' {
    return this.accounts()[portal]?.status ?? 'none';
  }

  protected statusLabel(portal: Portal): string {
    return STATUS_LABELS[this.status(portal)];
  }

  async save(portal: Portal): Promise<void> {
    const form = this.forms[portal];
    if (form.invalid || this.busy()) return form.markAllAsTouched();
    const { username, password } = form.getRawValue();
    this.busy.set(portal);
    try {
      this.set(await this.api.save(portal, username.trim(), password));
      this.toast(password ? 'Saved. The password is stored encrypted.' : 'Saved.');
    } catch {
      this.toast('Could not save the account.');
    } finally {
      this.busy.set(null);
    }
  }

  async forgetSession(portal: Portal): Promise<void> {
    if (!confirm('Forget the saved login? You will need to run portal-login again.')) return;
    try {
      this.set(await this.api.clearSession(portal));
    } catch {
      this.toast('Could not forget the login.');
    }
  }

  async remove(portal: Portal): Promise<void> {
    if (!confirm('Delete the saved username, password and login for this portal?')) return;
    try {
      await this.api.remove(portal);
      this.accounts.update((all) => {
        const rest = { ...all };
        delete rest[portal];
        return rest;
      });
      this.forms[portal].reset({ username: '', password: '' });
    } catch {
      this.toast('Could not delete the account.');
    }
  }

  private setUrls(list: PortalUrls): void {
    this.urls.update((all) => ({ ...all, [list.portal]: list }));
    this.urlForms[list.portal]?.reset(list.urls.join('\n'));
  }

  private set(account: PortalAccount): void {
    this.accounts.update((all) => ({ ...all, [account.portal]: account }));
    // The password field always starts empty: the stored password is never sent back.
    this.forms[account.portal]?.reset({ username: account.username ?? '', password: '' });
  }

  private toast(message: string): void {
    this.snack.open(message, 'OK', { duration: 4000 });
  }
}
