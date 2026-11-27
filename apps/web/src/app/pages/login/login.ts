import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal, type OnInit } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';

@Component({
  selector: 'app-login',
  imports: [
    ReactiveFormsModule,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatProgressBarModule,
  ],
  templateUrl: './login.html',
  styleUrl: './login.scss',
})
export class Login implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** Whether the server lets new accounts be created (it does unless SIGN_UP=closed). */
  protected readonly signUpAllowed = signal(false);
  /** Showing "Create an account" instead of "Sign in". */
  protected readonly signUpMode = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = inject(NonNullableFormBuilder).group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  async ngOnInit(): Promise<void> {
    try {
      this.signUpAllowed.set(await this.auth.signUpOpen());
      if (this.router.url.includes('sign-up') && this.signUpAllowed()) this.setMode(true);
    } catch {
      this.error.set('The server is not reachable. Is `pnpm dev` running?');
    }
  }

  /** Switches between signing in and creating an account; the 12-character rule only applies to new passwords. */
  protected setMode(signUp: boolean): void {
    this.signUpMode.set(signUp);
    this.error.set(null);
    const password = this.form.controls.password;
    password.setValidators(signUp ? [Validators.required, Validators.minLength(12)] : [Validators.required]);
    password.updateValueAndValidity();
  }

  async submit(): Promise<void> {
    if (this.form.invalid || this.busy()) return;
    const { email, password } = this.form.getRawValue();
    this.busy.set(true);
    this.error.set(null);
    try {
      await (this.signUpMode() ? this.auth.signUp(email, password) : this.auth.signIn(email, password));
      await this.router.navigateByUrl('/');
    } catch (error) {
      this.error.set(messageFor(error));
    } finally {
      this.busy.set(false);
    }
  }
}

function messageFor(error: unknown): string {
  if (!(error instanceof HttpErrorResponse)) return 'Something went wrong. Try again.';
  switch (error.status) {
    case 401:
      return 'Wrong e-mail or password.';
    case 403:
      return 'New accounts cannot be created at the moment. Sign in with an existing account.';
    case 409:
      return 'An account with this e-mail already exists. Sign in instead.';
    case 429:
      return 'Too many attempts. Wait 15 minutes and try again.';
    case 0:
      return 'The server is not reachable.';
    default:
      return typeof error.error?.message === 'string' ? error.error.message : 'Something went wrong. Try again.';
  }
}
