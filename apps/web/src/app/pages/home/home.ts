import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';

/** Placeholder start page behind the login; searches and matches arrive in F1.4 and later. */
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
        <p>Start with your applicant profile and documents. Searches come next (F1.4).</p>
      </mat-card-content>
      <mat-card-actions>
        <a mat-flat-button routerLink="/profile">Open profile</a>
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
