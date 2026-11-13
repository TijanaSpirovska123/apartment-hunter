import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';
import { AuthService } from './core/auth.service';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
  });

  it('renders the app name in the toolbar', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('mat-toolbar')?.textContent).toContain('Apartment Hunter');
  });

  it('shows the e-mail and a sign-out button only when signed in', async () => {
    const fixture = TestBed.createComponent(App);
    const compiled = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
    expect(compiled.querySelector('button')).toBeNull();

    const signedIn = TestBed.inject(AuthService).isSignedIn();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/auth/me')
      .flush({ id: 'u1', email: 'owner@example.com' });
    await signedIn;
    await fixture.whenStable();

    expect(compiled.querySelector('.email')?.textContent).toBe('owner@example.com');
    expect(compiled.querySelector('button')?.textContent).toContain('Sign out');
  });
});
