import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { Favorite } from '../../core/favorites.service';
import { FavoritesPage } from './favorites';

const fav: Favorite = {
  listingId: 'l1',
  title: '2-Zimmer-Wohnung in Freiburg',
  portal: 'wggesucht',
  url: 'https://www.wg-gesucht.de/1.html',
  imageUrl: 'https://img.example/1.jpg',
  warmRentEur: 950,
  coldRentEur: 800,
  m2: 55.5,
  rooms: 2,
  zip: '79102',
  city: 'Freiburg',
  favoritedAt: '2026-11-27T10:00:00Z',
  searchNames: ['Freiburg'],
  applicationStatus: 'sent',
  gone: false,
};

describe('FavoritesPage', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FavoritesPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => TestBed.resetTestingModule());

  async function render(items: Favorite[]) {
    const fixture = TestBed.createComponent(FavoritesPage);
    fixture.detectChanges();
    http.expectOne('/api/favorites').flush(items);
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, page: fixture.componentInstance };
  }

  it('lists a favorite with its facts, search and application status', async () => {
    const { el } = await render([fav]);
    const item = el.querySelector('.fav')!;
    expect(item.textContent).toContain('2-Zimmer-Wohnung in Freiburg');
    expect(item.textContent).toContain('Applied');
    const facts = Array.from(item.querySelectorAll('.facts span')).map((s) => s.textContent?.trim());
    expect(facts).toEqual(['950 € warm', '55,5 m²', '2 rooms', '79102 Freiburg', 'WG-Gesucht']);
    expect(item.textContent).toContain('search “Freiburg”');
  });

  it('says how to add one when empty', async () => {
    const { el } = await render([]);
    expect(el.querySelector('.empty')?.textContent).toContain('Favorite');
  });

  it('Remove takes it off the list', async () => {
    const { el, page, fixture } = await render([fav]);
    const done = page.remove(fav);
    const req = http.expectOne('/api/favorites/l1');
    expect(req.request.method).toBe('DELETE');
    req.flush(null);
    await done;
    fixture.detectChanges();
    expect(el.querySelector('.fav')).toBeNull();
  });
});
