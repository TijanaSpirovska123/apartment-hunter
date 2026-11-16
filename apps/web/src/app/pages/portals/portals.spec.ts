import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import type { PortalAccount } from '../../core/portal-accounts.service';
import { PortalsPage } from './portals';

const wg: PortalAccount = {
  portal: 'wggesucht',
  username: 'tijana@example.com',
  hasPassword: true,
  hasSession: true,
  status: 'ok',
  lastOkAt: '2026-11-16T10:00:00Z',
};

describe('PortalsPage', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PortalsPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  async function render(accounts: PortalAccount[]) {
    const fixture = TestBed.createComponent(PortalsPage);
    fixture.detectChanges();
    http.expectOne('/api/portal-accounts').flush(accounts);
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, page: fixture.componentInstance };
  }

  it('shows each portal with its status and the portal-login command', async () => {
    const { el } = await render([wg]);
    const cards = Array.from(el.querySelectorAll('.portal'));
    expect(cards).toHaveLength(4);
    const wgCard = cards.find((c) => c.textContent?.includes('WG-Gesucht'))!;
    expect(wgCard.querySelector('.status')?.textContent?.trim()).toBe('Logged in');
    expect(wgCard.textContent).toContain('pnpm portal-login wggesucht');
    expect(wgCard.querySelector<HTMLInputElement>('input[formControlName=username]')?.value).toBe('tijana@example.com');
    // The stored password never comes back into the form.
    expect(wgCard.querySelector<HTMLInputElement>('input[type=password]')?.value).toBe('');
    const isCard = cards.find((c) => c.textContent?.includes('ImmoScout24'))!;
    expect(isCard.querySelector('.status')?.textContent?.trim()).toBe('Not saved');
  });

  it('sends the password only when one is typed', async () => {
    const { page } = await render([wg]);
    const form = page['forms'].wggesucht;
    form.patchValue({ username: 'new-name' });
    let done = page.save('wggesucht');
    let req = http.expectOne('/api/portal-accounts/wggesucht');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ username: 'new-name' });
    req.flush({ ...wg, username: 'new-name' });
    await done;

    form.patchValue({ password: 'S3cret!' });
    done = page.save('wggesucht');
    req = http.expectOne('/api/portal-accounts/wggesucht');
    expect(req.request.body).toEqual({ username: 'new-name', password: 'S3cret!' });
    req.flush({ ...wg, username: 'new-name' });
    await done;
    expect(form.controls.password.value).toBe(''); // cleared after saving
  });

  it('does not save without a username', async () => {
    const { page } = await render([]);
    await page.save('kleinanzeigen');
    http.expectNone('/api/portal-accounts/kleinanzeigen');
  });
});
