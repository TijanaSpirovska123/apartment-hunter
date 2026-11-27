import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Login } from './login';

describe('Login', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Login],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  async function render(signUpOpen: boolean) {
    const fixture = TestBed.createComponent(Login);
    fixture.detectChanges();
    http.expectOne('/api/auth/status').flush({ signUpOpen });
    await new Promise((resolve) => setTimeout(resolve)); // let ngOnInit's await continue
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement, page: fixture.componentInstance };
  }

  function fill(el: HTMLElement, email: string, password: string) {
    for (const [selector, value] of [
      ['input[type=email]', email],
      ['input[type=password]', password],
    ]) {
      const input = el.querySelector<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  }

  it('starts on Sign in and switches to Create an account while sign-up is open', async () => {
    const { el, fixture } = await render(true);
    expect(el.querySelector('mat-card-title')?.textContent).toContain('Sign in');
    el.querySelector<HTMLButtonElement>('button.switch')!.click();
    fixture.detectChanges();
    expect(el.querySelector('mat-card-title')?.textContent).toContain('Create an account');
    expect(el.querySelector('button.switch')?.textContent).toContain('I already have an account');
  });

  it('creates an account with a password of at least 12 characters', async () => {
    const { el, page, fixture } = await render(true);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    el.querySelector<HTMLButtonElement>('button.switch')!.click();
    fixture.detectChanges();

    fill(el, 'friend@example.com', 'too short');
    fixture.detectChanges();
    expect(el.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(true);

    fill(el, 'friend@example.com', 'a long enough password');
    const done = page.submit();
    const req = http.expectOne('/api/auth/sign-up');
    expect(req.request.body).toEqual({ email: 'friend@example.com', password: 'a long enough password' });
    req.flush({ id: 'u2', email: 'friend@example.com' });
    await done;
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('hides Create an account when the server closed sign-up', async () => {
    const { el } = await render(false);
    expect(el.querySelector('button.switch')).toBeNull();
  });

  it('signs in and goes to the start page', async () => {
    const { el, page, fixture } = await render(false);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    expect(el.querySelector('mat-card-title')?.textContent).toContain('Sign in');

    fill(el, 'owner@example.com', 'secret password');
    const done = page.submit();
    const req = http.expectOne('/api/auth/sign-in');
    expect(req.request.body).toEqual({ email: 'owner@example.com', password: 'secret password' });
    req.flush({ id: 'u1', email: 'owner@example.com' });
    await done;
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('shows a plain message for a wrong password', async () => {
    const { el, page, fixture } = await render(false);
    fill(el, 'owner@example.com', 'wrong password');
    const done = page.submit();
    http.expectOne('/api/auth/sign-in').flush({ message: 'Wrong e-mail or password' }, { status: 401, statusText: 'Unauthorized' });
    await done;
    await fixture.whenStable();

    expect(el.querySelector('[role=alert]')?.textContent).toContain('Wrong e-mail or password.');
  });
});
