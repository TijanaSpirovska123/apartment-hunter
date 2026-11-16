import { PORTALS } from '@apartment-hunter/shared';
import { parsePortalLoginArgs, PORTAL_START_URLS, portalOnly, sessionCookieFrom, waitForApi } from './portal-login.js';

describe('portal-login', () => {
  it('parses the portal and defaults to the local API', () => {
    expect(parsePortalLoginArgs(['wggesucht'], {})).toEqual({ portal: 'wggesucht', apiUrl: 'http://localhost:3000/api' });
  });

  it('takes the API from --api= or API_URL, without a trailing slash', () => {
    expect(parsePortalLoginArgs(['kleinanzeigen', '--api=https://ah.example.com/api/'], {}).apiUrl).toBe(
      'https://ah.example.com/api',
    );
    expect(parsePortalLoginArgs(['kleinanzeigen'], { API_URL: 'http://127.0.0.1:3001/api' }).apiUrl).toBe(
      'http://127.0.0.1:3001/api',
    );
  });

  it('explains the usage for a missing or unknown portal', () => {
    expect(() => parsePortalLoginArgs([], {})).toThrow(/Usage: pnpm portal-login/);
    expect(() => parsePortalLoginArgs(['craigslist'], {})).toThrow(/portals: immoscout24/);
  });

  it('has a start page on each portal’s own site', () => {
    for (const portal of PORTALS) expect(PORTAL_START_URLS[portal]).toMatch(/^https:\/\/www\./);
  });

  it('keeps only the portal’s own cookies and storage', () => {
    const state = portalOnly('wggesucht', {
      cookies: [
        { name: 'a', domain: '.wg-gesucht.de' },
        { name: 'b', domain: 'www.wg-gesucht.de' },
        { name: 'c', domain: '.google.com' },
        { name: 'd', domain: 'evil-wg-gesucht.de' },
      ],
      origins: [{ origin: 'https://www.wg-gesucht.de' }, { origin: 'https://consent.example.com' }],
    });
    expect(state.cookies.map((c) => c.name)).toEqual(['a', 'b']);
    expect(state.origins).toEqual([{ origin: 'https://www.wg-gesucht.de' }]);
  });

  it('waits for an API that is restarting, then goes on', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls += 1;
      if (calls < 3) throw new TypeError('fetch failed');
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await waitForApi('http://api', { intervalMs: 1, fetchFn })).toBe(true);
    expect(calls).toBe(3);
  });

  it('gives up when the API stays down', async () => {
    const fetchFn = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await waitForApi('http://api', { timeoutMs: 20, intervalMs: 5, fetchFn })).toBe(false);
  });

  it('reads the app session cookie from Set-Cookie headers', () => {
    expect(sessionCookieFrom(['other=1; Path=/', 'ah_session=abc123; Path=/; HttpOnly; Secure'])).toBe('ah_session=abc123');
    expect(sessionCookieFrom(['ah_session=; Expires=Thu, 01 Jan 1970 00:00:00 GMT'])).toBeNull();
  });
});
