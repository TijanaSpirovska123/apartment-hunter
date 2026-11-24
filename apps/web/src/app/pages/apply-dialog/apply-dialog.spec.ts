import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { Application } from '../../core/applications.service';
import { ApplyDialog } from './apply-dialog';

const draft: Application = {
  id: 'a1',
  listingId: 'l1',
  listingTitle: 'Helle 2-Zimmer-Wohnung',
  listingUrl: 'https://www.wg-gesucht.de/wohnungen-in-Freiburg.1.html',
  portal: 'wggesucht',
  sendByHand: false,
  mode: 'one_tap',
  status: 'draft',
  message: 'Sehr geehrte Damen und Herren,\n\nmit großem Interesse …',
  documentIds: ['d1'],
  createdAt: '2026-11-23T10:00:00Z',
  queuedAt: null,
  sentAt: null,
  error: null,
  sendBlockedReason: null,
};
const documents = [
  { id: 'd1', kind: 'schufa', filename: 'schufa.pdf', sizeBytes: 1, createdAt: '2026-11-20T10:00:00Z' },
  { id: 'd2', kind: 'income', filename: 'gehalt.pdf', sizeBytes: 1, createdAt: '2026-11-20T10:00:00Z' },
];

const sending = { paused: false, maxPerHour: 10, portals: ['wggesucht'] };

describe('ApplyDialog', () => {
  let http: HttpTestingController;
  let closed: unknown[];

  beforeEach(async () => {
    closed = [];
    await TestBed.configureTestingModule({
      imports: [ApplyDialog],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: MAT_DIALOG_DATA, useValue: { listingId: 'l1', title: 'Helle 2-Zimmer-Wohnung' } },
        { provide: MatDialogRef, useValue: { close: (r?: unknown) => closed.push(r) } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve));
  const sendButton = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim().endsWith('Send')) as HTMLButtonElement;

  async function render(application = draft) {
    const fixture = TestBed.createComponent(ApplyDialog);
    fixture.detectChanges();
    const req = http.expectOne('/api/applications/draft');
    expect(req.request.body).toEqual({ listingId: 'l1' });
    req.flush(application);
    http.expectOne('/api/documents').flush(documents);
    http.expectOne('/api/sending').flush(sending);
    await settle();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, dialog: fixture.componentInstance };
  }

  it('shows the template message, the character count and the documents (ticked as in the draft)', async () => {
    const { el } = await render();
    expect((el.querySelector('textarea') as HTMLTextAreaElement).value).toBe(draft.message);
    expect(el.textContent).toContain(`${draft.message.length} / 1200`);
    const boxes = Array.from(el.querySelectorAll('mat-checkbox input')) as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, false]);
    expect(el.textContent).toContain('SCHUFA · schufa.pdf');
    expect(sendButton(el).disabled).toBe(false);
  });

  it('Send is disabled with the reason when there is no login on the portal', async () => {
    const { el } = await render({ ...draft, sendBlockedReason: 'Log in on wggesucht first.' });
    expect(sendButton(el).disabled).toBe(true);
    expect(el.querySelector('.state')?.textContent).toContain('Log in on wggesucht first');
    expect(el.querySelector('.mark-sent')).toBeNull();
  });

  describe('F4.4: portals sent by hand (ImmoScout24)', () => {
    const is24: Application = {
      ...draft,
      portal: 'immoscout24',
      listingUrl: 'https://www.immobilienscout24.de/expose/171890068',
      sendByHand: true,
      sendBlockedReason: 'ImmoScout24 blocks automated browsers, so you send this one yourself.',
    };

    it('shows Copy & open and Mark as sent instead of Send', async () => {
      const { el } = await render(is24);
      expect(sendButton(el)).toBeUndefined();
      expect(el.querySelector('.copy')?.textContent).toContain('Copy & open on ImmoScout24');
      expect(el.querySelector('.mark-sent')).not.toBeNull();
      expect(el.querySelector('.state')?.textContent).toContain('ImmoScout24 blocks automated browsers');
    });

    it('Copy & open copies the message, opens the listing and saves the edits', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      const { dialog } = await render(is24);
      (dialog as unknown as { message: { set(v: string): void } }).message.set('Hallo!');
      const done = dialog.copyAndOpen();
      expect(writeText).toHaveBeenCalledWith('Hallo!');
      expect(open).toHaveBeenCalledWith(is24.listingUrl, '_blank', 'noopener');
      await settle();
      const req = http.expectOne('/api/applications/a1');
      expect(req.request.body).toEqual({ message: 'Hallo!', documentIds: ['d1'] });
      req.flush({ ...is24, message: 'Hallo!' });
      await done;
      expect(closed).toEqual([]);
      open.mockRestore();
    });

    it('Mark as sent records it and closes', async () => {
      const { dialog } = await render(is24);
      const done = dialog.markSent();
      const req = http.expectOne('/api/applications/a1/mark-sent');
      expect(req.request.body).toEqual({ message: draft.message, documentIds: ['d1'] });
      req.flush({ ...is24, status: 'sent', mode: 'manual', sentAt: '2026-11-24T10:00:00Z' });
      await done;
      expect(closed[0]).toMatchObject({ status: 'sent', mode: 'manual' });
    });

    it('a hand-sent application says so', async () => {
      const { el } = await render({ ...is24, status: 'sent', mode: 'manual', sentAt: '2026-11-24T10:00:00Z' });
      expect(el.querySelector('.state')?.textContent).toContain('Sent by you on ImmoScout24');
      expect(el.querySelector('.mark-sent')).toBeNull();
    });
  });

  it('Send queues the edited message and documents and closes', async () => {
    const { dialog } = await render();
    (dialog as unknown as { toggle(id: string, on: boolean): void }).toggle('d2', true);
    const done = dialog.send();
    const req = http.expectOne('/api/applications/a1/send');
    expect(req.request.body).toEqual({ message: draft.message, documentIds: ['d1', 'd2'] });
    req.flush({ ...draft, status: 'queued', queuedAt: '2026-11-23T10:05:00Z' });
    await done;
    expect(closed[0]).toMatchObject({ status: 'queued' });
  });

  it('a queued application can be taken back to draft', async () => {
    const { dialog, el, fixture } = await render({ ...draft, status: 'queued', queuedAt: '2026-11-23T10:05:00Z' });
    expect(el.querySelector('.state')?.textContent).toContain('sends it within about a minute');
    const done = dialog.cancel();
    http.expectOne('/api/applications/a1/cancel').flush({ ...draft });
    await done;
    fixture.detectChanges();
    expect(sendButton(el).disabled).toBe(false);
  });

  it('saves the edited message and the ticked documents, then closes with the draft', async () => {
    const { dialog } = await render();
    (dialog as unknown as { message: { set(v: string): void } }).message.set('Hallo, ich hätte Interesse.');
    (dialog as unknown as { toggle(id: string, on: boolean): void }).toggle('d2', true);
    const done = dialog.save();
    const req = http.expectOne('/api/applications/a1');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ message: 'Hallo, ich hätte Interesse.', documentIds: ['d1', 'd2'] });
    req.flush({ ...draft, message: 'Hallo, ich hätte Interesse.', documentIds: ['d1', 'd2'] });
    await done;
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ id: 'a1', documentIds: ['d1', 'd2'] });
  });

  it('does not save a message over 1200 characters', async () => {
    const { dialog, el, fixture } = await render();
    (dialog as unknown as { message: { set(v: string): void } }).message.set('x'.repeat(1201));
    fixture.detectChanges();
    expect(el.querySelector('.over')?.textContent).toContain('1201 / 1200');
    await dialog.save();
    http.expectNone('/api/applications/a1');
  });

  it('Reset to template rewrites it with the ticked documents; Discard deletes the draft', async () => {
    const { dialog } = await render();
    const reset = dialog.regenerate();
    const req = http.expectOne('/api/applications/a1/regenerate');
    expect(req.request.body).toEqual({ documentIds: ['d1'] });
    req.flush({ ...draft, message: 'Neu geschrieben' });
    await reset;

    const gone = dialog.discard();
    await settle();
    const del = http.expectOne('/api/applications/a1');
    expect(del.request.method).toBe('DELETE');
    del.flush(null);
    await gone;
    expect(closed).toEqual(['discarded']);
  });

  it('a sent application is read-only', async () => {
    const { el } = await render({ ...draft, status: 'sent', sentAt: '2026-11-23T10:06:00Z' });
    expect(el.querySelector('.state')?.textContent).toContain('Sent on');
    expect((el.querySelector('textarea') as HTMLTextAreaElement).readOnly).toBe(true);
    expect(el.textContent).not.toContain('Save draft');
  });
});
