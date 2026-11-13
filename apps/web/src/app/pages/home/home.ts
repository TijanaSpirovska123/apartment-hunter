import { Component, inject } from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { AuthService } from '../../core/auth.service';

/** Placeholder start page behind the login; searches and matches arrive in F1.4 and later. */
@Component({
  selector: 'app-home',
  imports: [MatCardModule],
  template: `
    <mat-card appearance="outlined">
      <mat-card-header>
        <mat-card-title>Welcome</mat-card-title>
        <mat-card-subtitle>Signed in as {{ auth.user()?.email }}</mat-card-subtitle>
      </mat-card-header>
      <mat-card-content>
        <p>Profile, documents and searches come next (F1.3, F1.4). See docs/PLAN.md.</p>
      </mat-card-content>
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
