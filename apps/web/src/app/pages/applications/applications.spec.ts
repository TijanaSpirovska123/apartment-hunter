import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { ApplicationListItem } from '../../core/applications.service';
import { ApplicationsPage } from './applications';

const base: ApplicationListItem = {
  id: 'a1',
  listingId: 'l1',
  listingTitle: 'Helle 2-Zimmer-Wohnung',
  listingUrl: 'https://www.wg-gesucht.de/1.html',
  portal: 'wggesucht',
  sendByHand: false,
  mode: 'auto',
  status: 'failed',
  message: 'Guten Tag,\nmit großem Interesse …',
  documentIds: ['d1'],
  createdAt: '2026-11-25T08:00:00Z',
  queuedAt: '2026-11-25T08:00:00Z',
  sentAt: null,
  error: 'Validation error on the form',
  sendBlockedReason: null,
  city: 'Freiburg',
  zip: '79102',
  imageUrl: null,
  coldRentEur: 800,
  warmRentEur: 950,
  documents: [{ id: 'd1', kind: 'schufa', filename: 'schufa.pdf' }],
  hasScreenshot: true,
  startedAt: '2026-11-25T08:01:00Z',
};
const sent: ApplicationListItem = { ...base, id: 'a2', listingTitle: 'Altbau', status: 'sent', mode: 'manual', error: null, hasScreenshot: false, sentAt: '2026-11-24T10:00:00Z' };

describe('ApplicationsPage (F4.6)', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ApplicationsPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve));

  async function render(list: ApplicationListItem[]) {
    const fixture = TestBed.createComponent(ApplicationsPage);
    fixture.detectChanges();
    http.expectOne('/api/applications').flush(list);
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('shows each application with status, mode, error, message and documents', async () => {
    const { el } = await render([base, sent]);
    const items = Array.from(el.querySelectorAll('.application'));
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('Failed');
    expect(items[0].textContent).toContain('Automatic');
    expect(items[0].textContent).toContain('Validation error on the form');
    expect(items[0].textContent).toContain('950 € warm');
    expect(items[0].querySelector('.message .text')?.textContent).toContain('mit großem Interesse');
    expect(items[0].textContent).toContain('schufa.pdf');
    expect(items[1].textContent).toContain('Sent by you');
    expect(items[1].textContent).not.toContain('Send again');
  });

  it('"Send again" queues a failed application and reloads the list', async () => {
    const { fixture, el } = await render([base]);
    const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Send again'))!;
    button.click();
    const req = http.expectOne('/api/applications/a1/retry');
    expect(req.request.method).toBe('POST');
    req.flush({ ...base, status: 'queued', error: null });
    await settle();
    http.expectOne('/api/applications').flush([{ ...base, status: 'queued', error: null }]);
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain('Waiting to send');
  });

  it('loads the screenshot only when asked, through the signed-in API', async () => {
    const { fixture, el } = await render([base]);
    const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Screenshot'))!;
    button.click();
    const req = http.expectOne('/api/applications/a1/screenshot');
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['png'], { type: 'image/png' }));
    await settle();
    fixture.detectChanges();
    expect(el.querySelector('img.screenshot')?.getAttribute('src')).toMatch(/^blob:/);
  });

  it('filters by status', async () => {
    const { fixture, el } = await render([base, sent]);
    fixture.componentInstance['filter'].set('sent');
    fixture.detectChanges();
    expect(el.querySelectorAll('.application')).toHaveLength(1);
    expect(el.textContent).toContain('Altbau');
  });
});
