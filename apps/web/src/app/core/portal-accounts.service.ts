import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { Portal } from './searches.service';

export type PortalAccountStatus = 'ok' | 'needs_login' | 'blocked';

/** The API never returns the password or the session, only whether one is stored. */
export interface PortalAccount {
  portal: Portal;
  username: string | null;
  hasPassword: boolean;
  hasSession: boolean;
  status: PortalAccountStatus;
  lastOkAt: string | null;
}

@Injectable({ providedIn: 'root' })
export class PortalAccountsService {
  private readonly http = inject(HttpClient);

  list(): Promise<PortalAccount[]> {
    return firstValueFrom(this.http.get<PortalAccount[]>('/api/portal-accounts'));
  }

  /** An empty password keeps the stored one. */
  save(portal: Portal, username: string, password: string): Promise<PortalAccount> {
    return firstValueFrom(
      this.http.put<PortalAccount>(`/api/portal-accounts/${portal}`, { username, ...(password ? { password } : {}) }),
    );
  }

  clearSession(portal: Portal): Promise<PortalAccount> {
    return firstValueFrom(this.http.delete<PortalAccount>(`/api/portal-accounts/${portal}/session`));
  }

  remove(portal: Portal): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/portal-accounts/${portal}`));
  }
}
