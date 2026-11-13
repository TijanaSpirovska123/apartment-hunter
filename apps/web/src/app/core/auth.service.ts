import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface AuthUser {
  id: string;
  email: string;
}

/** Session state. The session itself lives in an httpOnly cookie the browser sends with every /api call. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly current = signal<AuthUser | null>(null);
  private checked = false;

  readonly user = this.current.asReadonly();
  readonly signedIn = computed(() => this.current() !== null);

  /** Asks the API once whether the cookie is still valid; afterwards answers from memory. */
  async isSignedIn(): Promise<boolean> {
    if (!this.checked) {
      try {
        this.current.set(await firstValueFrom(this.http.get<AuthUser>('/api/auth/me')));
      } catch {
        this.current.set(null);
      }
      this.checked = true;
    }
    return this.signedIn();
  }

  async signUpOpen(): Promise<boolean> {
    return (await firstValueFrom(this.http.get<{ signUpOpen: boolean }>('/api/auth/status'))).signUpOpen;
  }

  async signIn(email: string, password: string): Promise<void> {
    this.setUser(await firstValueFrom(this.http.post<AuthUser>('/api/auth/sign-in', { email, password })));
  }

  async signUp(email: string, password: string): Promise<void> {
    this.setUser(await firstValueFrom(this.http.post<AuthUser>('/api/auth/sign-up', { email, password })));
  }

  async signOut(): Promise<void> {
    try {
      await firstValueFrom(this.http.post('/api/auth/sign-out', {}));
    } finally {
      this.forget();
    }
  }

  /** Called when the API answers 401: the session expired or was signed out elsewhere. */
  forget(): void {
    this.current.set(null);
    this.checked = true;
  }

  private setUser(user: AuthUser): void {
    this.current.set(user);
    this.checked = true;
  }
}
