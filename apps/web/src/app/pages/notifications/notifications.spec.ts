import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { NotificationsService, type AppNotification } from '../../core/notifications.service';
import { NotificationsPage } from './notifications';

const flat: AppNotification = {
  id: 'n1',
  kind: 'match',
  title: '2-Zimmer-Wohnung in Freiburg',
  body: 'Passed your search filters (AI scoring is off).',
  createdAt: '2026-11-23T09:05:00Z',
  readAt: null,
  action: null,
  searchName: 'Freiburgs* Denzlingen',
  score: null,
  listing: {
    listingId: 'l1',
    portal: 'kleinanzeigen',
    url: 'https://www.kleinanzeigen.de/s-anzeige/1',
    imageUrl: 'https://img.example/1.jpg',
    warmRentEur: 1050,
    coldRentEur: 900,
    m2: 55.5,
    rooms: 2,
    zip: '79102',
    city: 'Freiburg',
  },
};
const alert: AppNotification = {
  id: 'n2',
  kind: 'portal_blocked',
  title: 'immoscout24 blocked us',
  body: 'Paused until 10:35.',
  createdAt: '2026-11-23T09:10:00Z',
  readAt: '2026-11-23T09:11:00Z',
  action: null,
  searchName: null,
  score: null,
  listing: null,
};

describe('NotificationsPage', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [NotificationsPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  async function render(items: AppNotification[]) {
    const fixture = TestBed.createComponent(NotificationsPage);
    fixture.detectChanges();
    http.expectOne('/api/notifications').flush({ items, unread: items.filter((n) => !n.readAt).length });
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, page: fixture.componentInstance };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('shows a flat with photo, rent, m², rooms, town, portal and reason; alerts without buttons', async () => {
    const { el, fixture } = await render([alert, flat]);
    const [first, second] = Array.from(el.querySelectorAll('.note'));
    expect(first?.textContent).toContain('immoscout24 blocked us');
    expect(first?.querySelector('.actions')).toBeNull();
    expect(second?.classList).toContain('unread');
    expect(second?.querySelector('img')?.getAttribute('src')).toBe('https://img.example/1.jpg');
    const facts = Array.from(second?.querySelectorAll('.facts span') ?? []).map((s) => s.textContent?.trim());
    expect(facts).toEqual(['1.050 € warm', '55,5 m²', '2 rooms', '79102 Freiburg', 'Kleinanzeigen']);
    expect(second?.textContent).toContain('AI scoring is off');
    expect(second?.textContent).toContain('search “Freiburgs* Denzlingen”');
    expect(second?.querySelector('.actions')?.textContent).toMatch(/Open.*Apply.*Skip/s);
    expect(TestBed.inject(NotificationsService).unread()).toBe(1);
    fixture.destroy();
  });

  it('clicking an unread entry marks it read; the toggle marks it unread again', async () => {
    const { page, fixture } = await render([flat]);
    const opened = page.open(flat);
    const req = http.expectOne('/api/notifications/n1/read');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ read: true });
    req.flush({ ...flat, readAt: '2026-11-23T09:20:00Z' });
    await Promise.resolve();
    http.expectOne('/api/notifications/unread-count').flush({ unread: 0 });
    await opened;

    const read = { ...flat, readAt: '2026-11-23T09:20:00Z' };
    const toggled = page.toggleRead(read, new Event('click'));
    expect(http.expectOne('/api/notifications/n1/read').request.body).toEqual({ read: false });
    fixture.destroy();
    void toggled;
  });

  it('Skip records the action; mark all as read calls the API', async () => {
    const { page, fixture } = await render([flat]);
    void page.skip(flat, new Event('click'));
    const skip = http.expectOne('/api/notifications/n1/action');
    expect(skip.request.body).toEqual({ action: 'skip' });

    void page.markAllRead();
    expect(http.expectOne('/api/notifications/read-all').request.method).toBe('POST');
    fixture.destroy();
  });

  it('puts the unread count in front of the tab title', () => {
    const title = TestBed.inject(Title);
    title.setTitle('Searches · Apartment Hunter');
    const bell = TestBed.inject(NotificationsService);
    bell.setUnread(3);
    expect(title.getTitle()).toBe('(3) Searches · Apartment Hunter');
    bell.setUnread(0);
    expect(title.getTitle()).toBe('Searches · Apartment Hunter');
  });
});
