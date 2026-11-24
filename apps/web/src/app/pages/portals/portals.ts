import { DatePipe } from '@angular/common';
import { Component, inject, signal, type OnInit } from '@angular/core';
import { FormControl, FormGroup, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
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
import { PORTAL_OPTIONS, type Portal } from '../../core/searches.service';

type AccountForm = FormGroup<{ username: FormControl<string>; password: FormControl<string> }>;

const STATUS_LABELS: Record<PortalAccountStatus | 'none', string> = {
  ok: 'Logged in',
  needs_login: 'Needs login',
  blocked: 'Blocked',
  none: 'Not saved',
};

/** Portal logins (F1.5): the owner's own accounts, created by hand on each portal. */
@Component({
  selector: 'app-portals',
  imports: [
    DatePipe,
    ReactiveFormsModule,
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

  protected readonly portals = PORTAL_OPTIONS.filter((p) => p.account !== false);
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

  private set(account: PortalAccount): void {
    this.accounts.update((all) => ({ ...all, [account.portal]: account }));
    // The password field always starts empty: the stored password is never sent back.
    this.forms[account.portal]?.reset({ username: account.username ?? '', password: '' });
  }

  private toast(message: string): void {
    this.snack.open(message, 'OK', { duration: 4000 });
  }
}
