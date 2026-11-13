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

  it('offers to create the owner account while sign-up is open', async () => {
    const { el } = await render(true);
    expect(el.querySelector('mat-card-title')?.textContent).toContain('Create the owner account');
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
