import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { isPortal, PORTAL_HOSTS, PORTALS, type Portal } from '@apartment-hunter/shared';
import { chromium } from 'playwright';
import { prefillUsername } from './login-prefill.js';

// F1.5: `pnpm portal-login <portal>` opens a visible browser on the portal. The owner logs in by hand
// (captchas included: the app never solves them); the username saved on the Portals page is filled in,
// the password is typed by the owner (the API never hands it out). On Enter, the browser's cookies and localStorage for
// that portal are sent to the API, which stores them encrypted. Nothing secret is printed or written
// to disk here.

/** Where the owner starts; each site's own "Anmelden" link leads to its login form. */
export const PORTAL_START_URLS: Record<Portal, string> = {
  immoscout24: 'https://www.immobilienscout24.de/',
  immowelt: 'https://www.immowelt.de/',
  immonet: 'https://www.immonet.de/',
  kleinanzeigen: 'https://www.kleinanzeigen.de/m-einloggen.html',
  wggesucht: 'https://www.wg-gesucht.de/',
  // No login: the listings link to their source sites (F2.7).
  immosuchmaschine: 'https://www.immosuchmaschine.de/',
  // No login needed to read; the landlord is contacted on the site by hand (F2.10).
  ohnemakler: 'https://www.ohne-makler.net/',
  // No login needed to read; the owner contacts Vonovia on its site by hand (F2.11).
  vonovia: 'https://www.vonovia.de/',
  // No login needed to read; the owner uses the exposé's contact form by hand (F2.12).
  immobilienmarkt1a: 'https://www.1a-immobilienmarkt.de/',
};

export interface PortalLoginArgs {
  portal: Portal;
  apiUrl: string;
}

export function parsePortalLoginArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): PortalLoginArgs {
  const [portal] = argv.filter((a) => a !== '' && !a.startsWith('--'));
  const apiFlag = argv.find((a) => a.startsWith('--api='))?.slice('--api='.length);
  if (!portal || !isPortal(portal)) {
    throw new Error(`Usage: pnpm portal-login <portal> [--api=http://localhost:3000/api]\n  portals: ${PORTALS.join(', ')}`);
  }
  return { portal, apiUrl: (apiFlag ?? env.API_URL ?? 'http://localhost:3000/api').replace(/\/+$/, '') };
}

interface StorageState {
  cookies: { domain: string }[];
  origins: { origin: string }[];
}

/** Keeps only the portal's own cookies and localStorage (the API filters the same way). */
export function portalOnly<T extends StorageState>(portal: Portal, state: T): T {
  const host = PORTAL_HOSTS[portal];
  const onPortal = (domain: string) => {
    const d = domain.replace(/^\./, '');
    return d === host || d.endsWith(`.${host}`);
  };
  return {
    ...state,
    cookies: state.cookies.filter((c) => onPortal(c.domain)),
    origins: state.origins.filter((o) => onPortal(new URL(o.origin).hostname)),
  };
}

/** The `ah_session` cookie from a sign-in response, ready for a Cookie header. */
export function sessionCookieFrom(setCookies: string[]): string | null {
  for (const header of setCookies) {
    const pair = header.split(';')[0]?.trim();
    if (pair?.startsWith('ah_session=') && pair.length > 'ah_session='.length) return pair;
  }
  return null;
}

/** Reads one line from the terminal; with `hidden`, typed characters are not echoed. */
function ask(question: string, hidden = false): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout, terminal: true });
  if (hidden) {
    // readline has no public "mute" switch; this private hook is the usual way to hide a password.
    const internal = rl as unknown as { _writeToOutput: (s: string) => void };
    internal._writeToOutput = (s: string) => {
      if (s.startsWith(question)) stdout.write(question);
    };
  }
  return new Promise((resolve) =>
    rl.question(question, (answer) => {
      if (hidden) stdout.write('\n');
      rl.close();
      resolve(answer);
    }),
  );
}

/**
 * Waits until the API answers, before the owner types anything. `pnpm dev` restarts the API on every
 * code change, which takes a few seconds; a sign-in sent in that gap would fail with ECONNREFUSED.
 */
export async function waitForApi(
  apiUrl: string,
  { timeoutMs = 30_000, intervalMs = 1000, fetchFn = fetch } = {},
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  let told = false;
  for (;;) {
    try {
      const res = await fetchFn(`${apiUrl}/health`);
      if (res.ok) return true;
    } catch {
      // not up (yet)
    }
    if (Date.now() >= deadline) return false;
    if (!told) {
      console.log(`Waiting for the API at ${apiUrl} (is pnpm dev running?) …`);
      told = true;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

async function signIn(apiUrl: string): Promise<string> {
  if (!(await waitForApi(apiUrl))) {
    throw new Error(`Cannot reach ${apiUrl}. Start the app with pnpm dev and try again.`);
  }
  console.log(`Sign in to Apartment Hunter (${apiUrl}).`);
  const email = process.env.AH_EMAIL ?? (await ask('E-mail: '));
  const password = await ask('Password: ', true);
  const res = await fetch(`${apiUrl}/auth/sign-in`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (res.status === 401) throw new Error('Wrong e-mail or password.');
  if (res.status === 429) throw new Error('Too many sign-in attempts. Wait 15 minutes.');
  if (!res.ok) throw new Error(`Sign-in failed (HTTP ${res.status}). Is the API running (pnpm dev)?`);
  const cookie = sessionCookieFrom(res.headers.getSetCookie());
  if (!cookie) throw new Error('Sign-in returned no session cookie.');
  return cookie;
}

/** The username saved on the Portals page for this portal, if any (the API never returns the password). */
async function savedUsername(apiUrl: string, appCookie: string, portal: Portal): Promise<string | null> {
  const res = await fetch(`${apiUrl}/portal-accounts`, { headers: { Cookie: appCookie } });
  if (!res.ok) return null;
  const accounts = (await res.json()) as { portal: string; username: string | null }[];
  return accounts.find((a) => a.portal === portal)?.username ?? null;
}

async function main(): Promise<number> {
  let args: PortalLoginArgs;
  try {
    args = parsePortalLoginArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }

  let appCookie: string;
  try {
    appCookie = await signIn(args.apiUrl);
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause?.code;
    console.error(
      cause === 'ECONNREFUSED' ? `Cannot reach ${args.apiUrl}. Start the app with pnpm dev.` : (error as Error).message,
    );
    return 1;
  }

  const username = await savedUsername(args.apiUrl, appCookie, args.portal).catch(() => null);
  const browser = await chromium.launch({ headless: false });
  let stopPrefill = () => {};
  try {
    const context = await browser.newContext({ locale: 'de-DE', viewport: null });
    const page = await context.newPage();
    if (username) {
      stopPrefill = prefillUsername(page, username, () => console.log(`  (filled in your username ${username})`));
    }
    await page.goto(PORTAL_START_URLS[args.portal]).catch(() => undefined);

    console.log(
      `\nA browser window is open on ${PORTAL_HOSTS[args.portal]}.\n` +
        '  1. Accept or reject cookies and open the login form ("Login" / "Anmelden").\n' +
        (username
          ? `  2. Your saved username (${username}) is filled in for you. Type your password and click Login.\n`
          : '  2. Log in with your account. (Save your username on the Portals page and it is filled in next time.)\n') +
        '     Solve any captcha yourself.\n' +
        '  3. When you see that you are logged in, come back here.\n',
    );
    const closed = new Promise<'closed'>((resolve) => browser.once('disconnected', () => resolve('closed')));
    const answer = await Promise.race([ask('Press Enter to save the login (or type "cancel"): '), closed]);
    if (answer === 'closed') {
      console.error('The browser was closed before saving. Nothing was saved.');
      return 1;
    }
    if (answer.trim().toLowerCase() === 'cancel') {
      console.log('Cancelled. Nothing was saved.');
      return 1;
    }

    const state = portalOnly(args.portal, await context.storageState());
    if (state.cookies.length === 0) {
      console.error(`No ${PORTAL_HOSTS[args.portal]} cookies found: it looks like you are not logged in. Nothing was saved.`);
      return 1;
    }
    const res = await fetch(`${args.apiUrl}/portal-accounts/${args.portal}/session`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: appCookie },
      body: JSON.stringify(state),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: unknown };
      const message = typeof body.message === 'string' ? body.message : JSON.stringify(body.message ?? res.statusText);
      console.error(`Saving failed (HTTP ${res.status}): ${message}`);
      return 1;
    }
    const account = (await res.json()) as { status: string };
    console.log(`Saved. ${args.portal} is now "${account.status}" (${state.cookies.length} cookies, stored encrypted).`);
    return 0;
  } finally {
    stopPrefill();
    await browser.close().catch(() => undefined);
    // Sign out of the app again so this terminal session leaves no valid cookie behind.
    await fetch(`${args.apiUrl}/auth/sign-out`, { method: 'POST', headers: { Cookie: appCookie } }).catch(() => undefined);
  }
}

if (process.argv[1]?.endsWith('portal-login.ts') || process.argv[1]?.endsWith('portal-login.js')) {
  process.exitCode = await main();
}
