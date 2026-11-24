import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { Search } from '../../core/searches.service';
import { SearchesPage } from './searches';

const search: Search = {
  id: 's1',
  name: 'Freiburg + Umland',
  active: true,
  minRooms: 2.5,
  maxRooms: 4,
  minM2: 60,
  maxM2: null,
  minRentEur: null,
  maxRentEur: 1400,
  areaPlaces: ['Freiburg im Breisgau', 'Denzlingen'],
  areaZips: ['79098', '79211'],
  description: 'Balkon',
  portals: ['immoscout24', 'wggesucht'],
  place: null,
  radiusKm: null,
  checkInterval: '4min',
  autoApply: false,
  minScore: 70,
  createdAt: '2026-11-16T08:00:00Z',
  lastCrawlAt: '2026-11-16T09:04:00Z',
  matchCount: 3,
};

const portalUrls = [
  { portal: 'immoscout24', urls: ['https://www.immobilienscout24.de/Suche/x'] },
  { portal: 'kleinanzeigen', urls: [] },
  { portal: 'wggesucht', urls: [] },
];

describe('SearchesPage', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SearchesPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  async function render(searches: Search[]) {
    const fixture = TestBed.createComponent(SearchesPage);
    fixture.detectChanges();
    http.expectOne('/api/searches').flush(searches);
    http.expectOne('/api/portal-urls').flush(portalUrls);
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, page: fixture.componentInstance };
  }

  it('shows each search with filters, last crawl time and match count', async () => {
    const { el } = await render([search]);
    expect(el.textContent).toContain('Freiburg + Umland');
    expect(el.textContent).toContain('2,5–4 rooms · from 60 m² · up to 1.400 €');
    expect(el.textContent).toContain('Freiburg im Breisgau, Denzlingen');
    expect(el.querySelector('.match-count')?.textContent?.trim()).toBe('3');
    expect(el.querySelector('.last-crawl')?.textContent).toMatch(/16\.11\.2026 \d\d:04/);
  });

  it('warns about portals of a search without a place that have no extra URL either', async () => {
    const { el } = await render([search]);
    expect(el.querySelector('.warn')?.textContent).toContain('No place set, and no extra URL for WG-Gesucht');
  });

  it('shows the place and radius of a search that has one, without a warning (F1.7)', async () => {
    const { el } = await render([{ ...search, areaPlaces: [], place: { zip: '04109', name: 'Leipzig', lat: 51.342, lng: 12.3747 }, radiusKm: 10 }]);
    expect(el.querySelector('.towns')?.textContent).toContain('Leipzig · 10 km');
    expect(el.querySelector('.warn')).toBeNull();
  });

  it('shows "Not yet" before the first crawl', async () => {
    const first = await render([{ ...search, lastCrawlAt: null }]);
    expect(first.el.querySelector('.last-crawl')?.textContent?.trim()).toBe('Not yet');
  });

  it('pauses a search through PATCH /active', async () => {
    const { page } = await render([search]);
    const done = page.toggle(search, false);
    const req = http.expectOne('/api/searches/s1/active');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ active: false });
    req.flush({ ...search, active: false });
    await done;
  });
});
