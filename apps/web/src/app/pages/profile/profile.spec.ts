import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ProfilePage } from './profile';

const profile = {
  displayName: 'Tijana',
  householdSize: 2,
  occupation: 'Engineer',
  netIncomeEur: 5000,
  moveInDate: '2027-01-01',
  pets: false,
  smoker: false,
  aboutText: 'Ruhig.',
  messageLanguage: 'de',
  members: [{ id: 'm1', fullName: 'Tijana', role: 'main applicant' }],
};

describe('ProfilePage', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProfilePage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  async function render(available = false, own: string | null = null) {
    const fixture = TestBed.createComponent(ProfilePage);
    fixture.detectChanges();
    http.expectOne('/api/profile').flush({ ...profile, ownMessage: own });
    http
      .expectOne('/api/documents')
      .flush([{ id: 'd1', kind: 'schufa', filename: 'schufa.pdf', sizeBytes: 20480, createdAt: '2026-11-13T10:00:00Z' }]);
    await new Promise((resolve) => setTimeout(resolve));
    http.expectOne('/api/message-assist').flush({ available });
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, page: fixture.componentInstance };
  }

  it('loads the profile, members and documents', async () => {
    const { el } = await render();
    expect(el.querySelector<HTMLInputElement>('input[formControlName=displayName]')?.value).toBe('Tijana');
    expect(el.querySelectorAll('.member')).toHaveLength(1);
    expect(el.textContent).toContain('schufa.pdf');
    expect(el.querySelector('a[aria-label=Download]')?.getAttribute('href')).toBe('/api/documents/d1/download');
  });

  it('saves the fields, then the members', async () => {
    const { page } = await render();
    const done = page.save();
    const put = http.expectOne('/api/profile');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toMatchObject({ displayName: 'Tijana', householdSize: 2, moveInDate: '2027-01-01' });
    put.flush(profile);
    await new Promise((resolve) => setTimeout(resolve));
    const members = http.expectOne('/api/profile/members');
    expect(members.request.body).toEqual({ members: [{ fullName: 'Tijana', role: 'main applicant' }] });
    members.flush(profile);
    await done;
  });

  it('refuses non-PDF files before uploading', async () => {
    const { page } = await render();
    const input = document.createElement('input');
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'photo.png', { type: 'image/png' })] });
    await page.upload(input);
    http.expectNone('/api/documents');
  });

  describe('My message (F4.7)', () => {
    const box = (el: HTMLElement) => el.querySelector<HTMLTextAreaElement>('textarea[formControlName=ownMessage]')!;
    const button = (el: HTMLElement, text: string) =>
      Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(text));

    it('shows the saved message and sends it with the profile', async () => {
      const { page, el } = await render(false, 'Hallo, ich möchte {title} mieten.');
      expect(box(el).value).toBe('Hallo, ich möchte {title} mieten.');
      const done = page.save();
      const put = http.expectOne('/api/profile');
      expect(put.request.body.ownMessage).toBe('Hallo, ich möchte {title} mieten.');
      put.flush(profile);
      await new Promise((resolve) => setTimeout(resolve));
      http.expectOne('/api/profile/members').flush(profile);
      await done;
    });

    it('without a key, explains how to switch AI help on and offers no AI buttons', async () => {
      const { el } = await render(false, 'Hallo');
      expect(el.textContent).toContain('ANTHROPIC_API_KEY');
      expect(button(el, 'Fix my mistakes')).toBeUndefined();
    });

    it('"Write from my notes" replaces the text with Claude’s, and Undo brings the notes back', async () => {
      const { fixture, page, el } = await render(true, 'ruhig, Lehrerin, langfristig');
      page['assistLanguage'].set('en');
      button(el, 'Write from my notes')!.click();
      const req = http.expectOne('/api/message-assist');
      expect(req.request.body).toEqual({ mode: 'write', text: 'ruhig, Lehrerin, langfristig', language: 'en' });
      req.flush({ text: 'Dear landlord, I am interested in {title}.' });
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      expect(box(el).value).toBe('Dear landlord, I am interested in {title}.');
      button(el, 'Undo')!.click();
      fixture.detectChanges();
      expect(box(el).value).toBe('ruhig, Lehrerin, langfristig');
    });

    it('warns above 1,200 characters', async () => {
      const { el } = await render(false, 'x'.repeat(1201));
      expect(el.textContent).toContain('some portals cut longer messages');
    });
  });
});
