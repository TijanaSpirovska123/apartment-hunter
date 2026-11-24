import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import type { Search } from '../../core/searches.service';
import { parseZips, SearchEditPage, zipsForTowns } from './search-edit';

const stored: Search = {
  id: 's1',
  name: 'Freiburg + Umland',
  active: true,
  minRooms: 2,
  maxRooms: null,
  minM2: null,
  maxM2: null,
  minRentEur: null,
  maxRentEur: 1400,
  areaPlaces: ['Denzlingen'],
  areaZips: ['79211', '79999'],
  description: null,
  portals: ['wggesucht'],
  checkInterval: 'hourly',
  autoApply: false,
  minScore: 70,
  createdAt: '2026-11-16T08:00:00Z',
  lastCrawlAt: null,
  matchCount: 0,
};

const portalUrls = [
  { portal: 'immoscout24', urls: ['https://www.immobilienscout24.de/Suche/x'], defaults: [] },
  { portal: 'kleinanzeigen', urls: [], defaults: [] },
  { portal: 'wggesucht', urls: [], defaults: [] },
];

describe('postcode helpers', () => {
  it('parses commas, spaces and semicolons', () => {
    expect(parseZips('79098, 79100 79102;79104\n')).toEqual(['79098', '79100', '79102', '79104']);
  });

  it("fills in the chosen towns' postcodes and keeps manual ones", () => {
    expect(zipsForTowns(['Denzlingen', 'Waldkirch'], ['79999'])).toEqual(['79183', '79211', '79999']);
  });

  it('drops the postcodes of a town that was deselected', () => {
    expect(zipsForTowns(['Waldkirch'], ['79183', '79211'])).toEqual(['79183']);
  });
});

describe('SearchEditPage', () => {
  let http: HttpTestingController;

  async function setup(id: string | null) {
    await TestBed.configureTestingModule({
      imports: [SearchEditPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(id ? { id } : {}) } } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(SearchEditPage);
    fixture.detectChanges();
    return { fixture, page: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve));

  it('creates a search with the default 4-minute interval and fills postcodes from towns', async () => {
    const { page } = await setup(null);
    const form = page['form'];
    form.patchValue({ name: 'Freiburg', maxRentEur: 1200 });
    form.controls.areaPlaces.setValue(['Freiburg im Breisgau', 'Denzlingen']);
    expect(parseZips(form.controls.areaZips.value)).toContain('79211');
    page['togglePortal']('kleinanzeigen', true);

    const done = page.save();
    const req = http.expectOne('/api/searches');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toMatchObject({
      name: 'Freiburg',
      maxRentEur: 1200,
      checkInterval: '4min',
      areaPlaces: ['Freiburg im Breisgau', 'Denzlingen'],
      portals: ['kleinanzeigen'],
    });
    expect(req.request.body).not.toHaveProperty('portalSearchUrls'); // F1.6: URLs are on the Portals page
    expect(req.request.body.areaZips).toHaveLength(13);
    req.flush({ ...stored, name: 'Freiburg' });
    await done;
  });

  it('does not send while a range is upside down or no portal is chosen', async () => {
    const { page } = await setup(null);
    const form = page['form'];
    form.patchValue({ name: 'x', minRooms: 4, maxRooms: 2 });
    page['togglePortal']('immoscout24', true);
    await page.save();
    expect(page['rangeError']('maxRooms')).toBe(true);

    form.patchValue({ maxRooms: 5 });
    page['togglePortal']('immoscout24', false);
    await page.save();
    http.expectNone('/api/searches');
  });

  it('loads a stored search without overwriting its postcodes, and saves with PUT', async () => {
    const { page } = await setup('s1');
    http.expectOne('/api/searches/s1').flush(stored);
    await settle();
    expect(page['form'].controls.areaZips.value).toBe('79211, 79999');

    const done = page.save();
    const req = http.expectOne('/api/searches/s1');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toMatchObject({ checkInterval: 'hourly', areaZips: ['79211', '79999'], portals: ['wggesucht'] });
    req.flush(stored);
    await done;
  });

  it('says per ticked portal how many URLs the Portals page has, and warns when there is none (F1.6)', async () => {
    const { fixture, page, el } = await setup(null);
    http.expectOne('/api/portal-urls').flush(portalUrls);
    await settle();
    page['togglePortal']('immoscout24', true);
    page['togglePortal']('wggesucht', true);
    fixture.detectChanges();
    expect(el.textContent).toContain('Read from 1 URL(s) on the Portals page.');
    expect(el.querySelector('.warn')?.textContent).toContain('No search URL for WG-Gesucht yet');
  });
});
