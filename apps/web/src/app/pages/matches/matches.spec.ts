import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { Match } from '../../core/matches.service';
import { MatchesPage } from './matches';

const match: Match = {
  listingId: 'l1',
  title: 'Helle 2-Zimmer-Wohnung',
  portal: 'kleinanzeigen',
  url: 'https://www.kleinanzeigen.de/s-anzeige/1',
  imageUrl: 'https://img.example/1.jpg',
  warmRentEur: 1050,
  coldRentEur: 900,
  m2: 55.5,
  rooms: 2,
  zip: '79102',
  city: 'Freiburg',
  firstSeenAt: '2026-11-23T08:00:00Z',
  score: 81,
  status: 'new',
  notificationId: 'n1',
  searches: [
    { searchId: 's1', searchName: 'Freiburg', decision: 'notify', score: 81, reason: 'Quiet, balcony.' },
    { searchId: 's2', searchName: 'Umland', decision: 'skip', score: null, reason: 'rent 1.050 € above 1.000 €' },
  ],
};
const filtered: Match = {
  ...match,
  listingId: 'l2',
  title: 'Wohnungstausch',
  score: null,
  status: 'filtered',
  notificationId: null,
  searches: [{ searchId: 's1', searchName: 'Freiburg', decision: 'skip', score: null, reason: 'swap offer' }],
};

describe('MatchesPage', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MatchesPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve));

  async function render(matches: Match[]) {
    const fixture = TestBed.createComponent(MatchesPage);
    fixture.detectChanges();
    http.expectOne('/api/searches').flush([{ id: 's1', name: 'Freiburg' }]);
    await settle();
    http.expectOne('/api/matches').flush(matches);
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, page: fixture.componentInstance };
  }

  it('shows each flat with score, facts, status and why each search passed or skipped it', async () => {
    const { el } = await render([match, filtered]);
    const [first, second] = Array.from(el.querySelectorAll('li.match'));
    expect(first?.querySelector('.score')?.textContent?.trim()).toBe('81');
    const facts = Array.from(first?.querySelectorAll('.facts span') ?? []).map((s) => s.textContent?.trim());
    expect(facts).toEqual(['1.050 € warm', '55,5 m²', '2 rooms', '79102 Freiburg', 'Kleinanzeigen']);
    const searches = Array.from(first?.querySelectorAll('.searches li') ?? []).map((li) =>
      [li.querySelector('.search-name'), li.querySelector('.reason')].map((e) => e?.textContent?.trim()).join(' '),
    );
    expect(searches).toEqual(['Freiburg · 81/100: Quiet, balcony.', 'Umland: rent 1.050 € above 1.000 €']);
    expect(first?.querySelector('.status')?.textContent).toContain('New');
    expect(first?.textContent).toMatch(/Open.*Apply.*Skip/s);

    expect(second?.classList).toContain('dim');
    expect(second?.querySelector('.status')?.textContent).toContain('Filtered out');
    expect(second?.textContent).not.toContain('Skip'); // nothing to skip: it was never notified
  });

  it('filters by search and can include filtered-out flats', async () => {
    const { page } = await render([match]);
    void page.setSearch('s1');
    await settle();
    const bySearch = http.expectOne((r) => r.url === '/api/matches');
    expect(bySearch.request.params.get('searchId')).toBe('s1');
    expect(bySearch.request.params.has('all')).toBe(false);
    bySearch.flush([match]);
    await settle();

    void page.setIncludeFiltered(true);
    await settle();
    const all = http.expectOne((r) => r.url === '/api/matches');
    expect(all.request.params.get('all')).toBe('true');
    all.flush([match, filtered]);
  });

  it('Skip goes through the flat’s bell entry and updates the status', async () => {
    const { page, fixture, el } = await render([match]);
    const done = page.skip(match);
    const req = http.expectOne('/api/notifications/n1/action');
    expect(req.request.body).toEqual({ action: 'skip' });
    req.flush({});
    await settle();
    http.expectOne('/api/notifications/unread-count').flush({ unread: 0 });
    await done;
    fixture.detectChanges();
    expect(el.querySelector('.status')?.textContent).toContain('Skipped');
  });
});
