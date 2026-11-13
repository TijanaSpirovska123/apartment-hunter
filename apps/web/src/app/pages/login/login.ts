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

  /** True until the owner account exists: the page then creates it instead of signing in. */
  protected readonly signUpMode = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = inject(NonNullableFormBuilder).group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  async ngOnInit(): Promise<void> {
    try {
      const open = await this.auth.signUpOpen();
      this.signUpMode.set(open);
      if (open) this.form.controls.password.addValidators(Validators.minLength(12));
    } catch {
      this.error.set('The server is not reachable. Is `pnpm dev` running?');
    }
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
      return 'Sign-up is closed. Sign in with the owner account.';
    case 429:
      return 'Too many attempts. Wait 15 minutes and try again.';
    case 0:
      return 'The server is not reachable.';
    default:
      return typeof error.error?.message === 'string' ? error.error.message : 'Something went wrong. Try again.';
  }
}
