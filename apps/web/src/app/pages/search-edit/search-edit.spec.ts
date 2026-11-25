import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import type { Place, Search } from '../../core/searches.service';
import { SearchEditPage, shortUrl } from './search-edit';

const freiburg = { zip: '79098', name: 'Freiburg im Breisgau', lat: 47.9942, lng: 7.847 };
const leipzig: Place = { zip: '04109', name: 'Leipzig', district: 'Kreisfreie Stadt Leipzig', lat: 51.342, lng: 12.3747, label: '04109 Leipzig' };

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
  place: freiburg,
  radiusKm: 20,
  checkInterval: 'hourly',
  autoApply: false,
  minScore: 70,
  createdAt: '2026-11-16T08:00:00Z',
  lastCrawlAt: null,
  matchCount: 0,
};

describe('form helpers', () => {
  it('shortens URLs for the list of pages read', () => {
    expect(shortUrl('https://www.wg-gesucht.de/wohnungen-in-Leipzig.77.2.1.0.html')).toBe('wg-gesucht.de/wohnungen-in-Leipzig.77.2.1.0.html');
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

  const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

  it('creates a search around a place picked from the suggestions (F1.7)', async () => {
    const { page } = await setup(null);
    page['form'].patchValue({ name: 'Leipzig', maxRentEur: 900, areaPlaces: ['Leipzig', 'Markkleeberg'], radiusKm: 10 });
    page['placeQuery'].setValue('leip');
    await settle(250);
    http.expectOne((r) => r.url === '/api/places' && r.params.get('q') === 'leip').flush([leipzig]);
    await settle();
    expect(page['placeOptions']()).toEqual([leipzig]);
    page['pickPlace'](leipzig);
    page['togglePortal']('kleinanzeigen', true);

    const done = page.save();
    const req = http.expectOne('/api/searches');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toMatchObject({
      name: 'Leipzig',
      maxRentEur: 900,
      checkInterval: '4min',
      place: { zip: '04109', name: 'Leipzig', lat: 51.342, lng: 12.3747 },
      radiusKm: 10,
      areaPlaces: ['Leipzig', 'Markkleeberg'],
      areaZips: [],
      portals: ['kleinanzeigen'],
    });
    req.flush({ ...stored, name: 'Leipzig' });
    await done;
  });

  it('does not send without a picked place, with a range upside down or without a portal', async () => {
    const { page } = await setup(null);
    const form = page['form'];
    form.patchValue({ name: 'x' });
    page['togglePortal']('immoscout24', true);
    page['placeQuery'].setValue('Leipzig'); // typed, but no suggestion picked
    await page.save();

    page['pickPlace'](leipzig);
    form.patchValue({ minRooms: 4, maxRooms: 2 });
    await page.save();
    expect(page['rangeError']('maxRooms')).toBe(true);

    form.patchValue({ maxRooms: 5 });
    page['togglePortal']('immoscout24', false);
    await page.save();
    http.expectNone('/api/searches');
  });

  it('typing over a picked place clears it until a new one is picked', async () => {
    const { page } = await setup(null);
    page['pickPlace'](leipzig);
    page['placeQuery'].setValue('Hamb');
    await settle(250);
    expect(page['form'].controls.place.value).toBeNull();
    http.expectOne((r) => r.url === '/api/places').flush([]);
  });

  it('loads a stored search with its place, previews what it reads, and saves with PUT', async () => {
    const { fixture, page, el } = await setup('s1');
    http.expectOne('/api/searches/s1').flush(stored);
    await settle();
    expect(page['form'].controls.areaZips.value).toEqual(['79211', '79999']);
    expect(page['form'].controls.areaPlaces.value).toEqual(['Denzlingen']);
    expect(page['placeQuery'].value).toBe('79098 Freiburg im Breisgau');

    const preview = http.expectOne('/api/searches/preview-sources');
    expect(preview.request.body).toEqual({ portals: ['wggesucht'], place: freiburg, radiusKm: 20 });
    preview.flush({
      sources: [{ portal: 'wggesucht', url: 'https://www.wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html', origin: 'place' }],
      pending: [],
    });
    await settle();
    fixture.detectChanges();
    expect(el.textContent).toContain('Reads 1 page(s)');
    expect(el.textContent).toContain('wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau.43.2.1.0.html');

    const done = page.save();
    const req = http.expectOne('/api/searches/s1');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toMatchObject({ checkInterval: 'hourly', areaZips: ['79211', '79999'], place: freiburg, radiusKm: 20 });
    req.flush(stored);
    await done;
  });

  it('says when a portal has nothing within the radius, and when Kleinanzeigen is looked up first', async () => {
    const { fixture, el } = await setup('s1');
    http.expectOne('/api/searches/s1').flush({ ...stored, portals: ['wggesucht', 'kleinanzeigen'] });
    await settle();
    http.expectOne('/api/searches/preview-sources').flush({ sources: [], pending: ['kleinanzeigen'] });
    await settle();
    fixture.detectChanges();
    expect(el.querySelector('.warn')?.textContent).toContain('WG-Gesucht has no page within 20 km of Freiburg im Breisgau');
    expect(el.textContent).toContain('is looked up on Kleinanzeigen at the first check');
  });

  it('offers the towns and postcodes inside the radius; choosing towns narrows the postcodes', async () => {
    const { page } = await setup('s1');
    http.expectOne('/api/searches/s1').flush({ ...stored, areaPlaces: [], areaZips: [] });
    await settle();
    const nearby = http.expectOne((r) => r.url === '/api/places/nearby');
    expect(nearby.request.params.get('radiusKm')).toBe('20');
    nearby.flush([
      { name: 'Freiburg im Breisgau', zips: ['79098', '79100'], km: 0 },
      { name: 'Denzlingen', zips: ['79211'], km: 9 },
    ]);
    await settle();
    expect(page['townOptions']().map((t) => t.name)).toEqual(['Freiburg im Breisgau', 'Denzlingen']);
    expect(page['zipOptions']().map((z) => z.zip)).toEqual(['79098', '79100', '79211']);

    page['form'].controls.areaZips.setValue(['79098', '79211']);
    page['form'].controls.areaPlaces.setValue(['Denzlingen']);
    expect(page['zipOptions']().map((z) => z.zip)).toEqual(['79211']);
    expect(page['form'].controls.areaZips.value).toEqual(['79211']); // Freiburg's postcode went with the town
  });

  it('keeps towns and postcodes chosen earlier listed even when they are outside the radius', async () => {
    const { page } = await setup('s1');
    http.expectOne('/api/searches/s1').flush(stored); // Denzlingen, 79211, 79999
    await settle();
    http.expectOne((r) => r.url === '/api/places/nearby').flush([]);
    await settle();
    expect(page['townOptions']()).toEqual([{ name: 'Denzlingen', km: null }]);
    expect(page['zipOptions']().map((z) => z.zip)).toEqual(['79211', '79999']);
  });
});
