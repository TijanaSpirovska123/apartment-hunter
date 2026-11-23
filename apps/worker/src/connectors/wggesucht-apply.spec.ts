import { classifyContactPage, wgContactUrl } from './wggesucht-apply.js';

describe('wgContactUrl (F4.3)', () => {
  it('turns a listing URL into its "Nachricht senden" URL', () => {
    expect(wgContactUrl('https://www.wg-gesucht.de/wohnungen-in-Freiburg-im-Breisgau-Wiehre.14286705.html')).toBe(
      'https://www.wg-gesucht.de/nachricht-senden/wohnungen-in-Freiburg-im-Breisgau-Wiehre.14286705.html',
    );
    expect(wgContactUrl('https://www.wg-gesucht.de/nachricht-senden/wg-zimmer-in-Berlin.123.html')).toBe(
      'https://www.wg-gesucht.de/nachricht-senden/wg-zimmer-in-Berlin.123.html',
    );
  });

  it('refuses other sites and pages that are not listings', () => {
    expect(() => wgContactUrl('https://evil.example/wohnungen-in-X.1.html')).toThrow(/wg-gesucht\.de/);
    expect(() => wgContactUrl('https://www.wg-gesucht.de/wohnungen-in-Freiburg.43.2.1.0.html?x')).not.toThrow();
    expect(() => wgContactUrl('https://www.wg-gesucht.de/mein-konto.html')).toThrow(/Not a WG-Gesucht listing/);
  });
});

describe('classifyContactPage (F4.3)', () => {
  const page = { title: 'Nachricht senden', text: '', hasForm: false, hasLoginForm: false };

  it('the message form (WG-Gesucht answers it with HTTP 404, so the status alone means nothing)', () => {
    expect(classifyContactPage({ ...page, status: 404, hasForm: true, hasLoginForm: true })).toEqual({ kind: 'form' });
  });

  it('the logged-out page', () => {
    const text = 'Schön, dass Sie vorbeischauen! Konto bereits vorhanden? Bitte loggen Sie sich hier ein.';
    expect(classifyContactPage({ ...page, text, hasLoginForm: true })).toEqual({ kind: 'login' });
  });

  it('a captcha or block page', () => {
    expect(classifyContactPage({ ...page, status: 403 })).toEqual({ kind: 'blocked', reason: 'HTTP 403' });
    expect(classifyContactPage({ ...page, text: 'Bitte bestätigen Sie: Ich bin kein Roboter' })).toEqual({
      kind: 'blocked',
      reason: 'robot check',
    });
  });

  it('a deactivated listing', () => {
    const text = 'Diese Anzeige ist deaktiviert. Daher ist eine Kontaktaufnahme zurzeit nicht möglich.';
    expect(classifyContactPage({ ...page, status: 404, text })).toEqual({ kind: 'offline' });
  });

  it('anything else (listing gone, already in a conversation)', () => {
    expect(classifyContactPage({ ...page, text: 'Diese Anzeige ist nicht mehr verfügbar.' })).toEqual({ kind: 'other' });
  });
});
