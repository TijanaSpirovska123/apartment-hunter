import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';

/** Start page behind the login; matches arrive in Phase 3. */
@Component({
  selector: 'app-home',
  imports: [MatCardModule, MatButtonModule, RouterLink],
  template: `
    <mat-card appearance="outlined">
      <mat-card-header>
        <mat-card-title>Welcome</mat-card-title>
        <mat-card-subtitle>Signed in as {{ auth.user()?.email }}</mat-card-subtitle>
      </mat-card-header>
      <mat-card-content>
        <p>Fill in your applicant profile and documents, then create a search: towns, rent, rooms, size and the portals to watch.</p>
      </mat-card-content>
      <mat-card-actions>
        <a mat-flat-button routerLink="/searches">Searches</a>
        <a mat-button routerLink="/profile">Profile</a>
      </mat-card-actions>
    </mat-card>
  `,
  styles: `
    :host {
      display: block;
      max-width: 720px;
      margin: 32px auto;
      padding: 0 16px;
    }
  `,
})
export class Home {
  protected readonly auth = inject(AuthService);
}
