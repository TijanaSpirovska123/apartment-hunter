import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  PortalBlockedError,
  type ApplicationRequest,
  type ApplyResult,
  type NormalizedListing,
} from '@apartment-hunter/shared';
import { chromium, type BrowserContext, type BrowserContextOptions, type Page } from 'playwright';
import { assertPortalUrl, blockReasonForPage, blockReasonForStatus } from './block.js';
import { portalOnly } from '../portal-login.js';
import { BROWSER_USER_AGENT } from './browser.js';

// F4.3: sends the application message through WG-Gesucht's own "Nachricht senden" form, in the owner's
// logged-in session. Form as of 2026-11: <form id="messenger_form"> with <textarea id="message_input">
// and <button class="create_new_conversation">Senden</button>; an informational "Wichtige
// Sicherheitstipps" dialog (#sec_advice_submit_button) opens first. Text only: attachments would be
// uploaded to the owner's WG-Gesucht file storage, and WG-Gesucht advises against sending personal
// documents up front; the message says the documents are ready on request.

const SELECTORS = {
  form: '#messenger_form',
  message: '#message_input',
  send: '#messenger_form button.create_new_conversation[type="submit"]',
  safetyTips: '#sec_advice_submit_button',
  loginForm: '#login_form',
  error: '#validation-error-placeholder',
} as const;

export interface WgApplyOptions {
  /** Fill the form, take the screenshot, but never press "Senden" (pnpm apply-check). */
  dryRun?: boolean;
  /** Save the page HTML and screenshots here (for fixing selectors). */
  debugDir?: string;
  /** Pauses between steps, like a person; tests pass 0. */
  pauseMs?: () => number;
}

/** "https://www.wg-gesucht.de/wohnungen-in-X.123.html" → ".../nachricht-senden/wohnungen-in-X.123.html". */
export function wgContactUrl(listingUrl: string): string {
  const url = assertPortalUrl('wggesucht', listingUrl);
  const path = url.pathname.replace(/^\/(nachricht-senden\/)?/, '');
  if (!/\.\d+\.html$/.test(path)) throw new Error(`Not a WG-Gesucht listing URL: ${listingUrl}`);
  return `https://www.wg-gesucht.de/nachricht-senden/${path}`;
}

export type ContactPageKind = 'form' | 'login' | 'blocked' | 'offline' | 'other';

/** What the contact page turned out to be. A captcha/block page wins over everything else. */
export function classifyContactPage(page: {
  status?: number;
  title: string;
  text: string;
  hasForm: boolean;
  hasLoginForm: boolean;
}): { kind: ContactPageKind; reason?: string } {
  const blocked = blockReasonForStatus(page.status) ?? (page.hasForm ? null : blockReasonForPage(page));
  if (blocked) return { kind: 'blocked', reason: blocked };
  if (page.hasForm) return { kind: 'form' };
  // Logged out: "Schön, dass Sie vorbeischauen! … Bitte loggen Sie sich hier ein."
  if (page.hasLoginForm && /bitte loggen sie sich|einloggen|vorbeischauen/i.test(page.text)) return { kind: 'login' };
  // "Diese Anzeige ist deaktiviert. Daher ist eine Kontaktaufnahme zurzeit nicht möglich."
  if (/anzeige ist deaktiviert|kontaktaufnahme zurzeit nicht möglich/i.test(page.text)) return { kind: 'offline' };
  return { kind: 'other' };
}

const defaultPause = () => 1200 + Math.floor(Math.random() * 1800);

/** Sends one application on WG-Gesucht. Throws PortalBlockedError on a captcha or block page. */
export async function applyOnWgGesucht(
  listing: NormalizedListing,
  request: ApplicationRequest,
  options: WgApplyOptions = {},
): Promise<ApplyResult> {
  const contactUrl = wgContactUrl(listing.url);
  const pause = options.pauseMs ?? defaultPause;
  const browser = await chromium.launch({ headless: true });
  let context: BrowserContext | null = null;
  try {
    context = await browser.newContext({
      // A Playwright storageState saved by `pnpm portal-login wggesucht`.
      storageState: request.account.sessionState as BrowserContextOptions['storageState'],
      locale: 'de-DE',
      timezoneId: 'Europe/Berlin',
      userAgent: BROWSER_USER_AGENT,
      viewport: { width: 1366, height: 900 },
    });
    const page = await context.newPage();
    // WG-Gesucht answers this page with HTTP 404 even when it shows the form: judge by the content.
    const response = await page.goto(contactUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForSelector(`${SELECTORS.form}, ${SELECTORS.loginForm}`, { timeout: 15_000 }).catch(() => undefined);
    await debug(page, options, 'contact');

    const kind = classifyContactPage({
      status: response?.status(),
      title: await page.title(),
      text: await page.locator('body').innerText().catch(() => ''),
      hasForm: (await page.locator(SELECTORS.message).count()) > 0,
      hasLoginForm: (await page.locator(SELECTORS.loginForm).count()) > 0,
    });
    if (kind.kind === 'blocked') throw new PortalBlockedError('wggesucht', kind.reason ?? 'block page');
    if (kind.kind === 'login') {
      return {
        status: 'needs_user',
        sessionExpired: true,
        error: 'The WG-Gesucht login has expired. Run "pnpm portal-login wggesucht" and send again.',
        screenshot: await page.screenshot({ fullPage: true }),
      };
    }
    if (kind.kind === 'offline') {
      // Nothing to retry: the landlord took the listing offline.
      return {
        status: 'failed',
        error: 'The listing is deactivated on WG-Gesucht, so it cannot be contacted.',
        screenshot: await page.screenshot({ fullPage: true }),
        sessionState: portalOnly('wggesucht', await context.storageState()),
      };
    }
    if (kind.kind === 'other') {
      return {
        status: 'needs_user',
        error:
          'WG-Gesucht did not show the message form (maybe you already wrote to this landlord). ' +
          'Open the listing and check by hand.',
        screenshot: await page.screenshot({ fullPage: true }),
        sessionState: portalOnly('wggesucht', await context.storageState()),
      };
    }

    // The safety-tips dialog only informs; it has to be closed before the form can be used.
    const tips = page.locator(SELECTORS.safetyTips);
    if (await tips.isVisible().catch(() => false)) {
      await page.waitForTimeout(pause());
      await tips.click();
    }

    await page.waitForTimeout(pause());
    await page.locator(SELECTORS.message).fill(request.message);
    await page.waitForTimeout(pause());

    if (options.dryRun) {
      await debug(page, options, 'filled');
      return {
        status: 'needs_user',
        error: 'Dry run: the form was filled but not sent.',
        screenshot: await page.screenshot({ fullPage: true }),
        sessionState: portalOnly('wggesucht', await context.storageState()),
      };
    }

    await page.locator(SELECTORS.send).click();
    const outcome = await waitForOutcome(page, request.message);
    await debug(page, options, 'after-send');
    const screenshot = await page.screenshot({ fullPage: true });
    const sessionState = portalOnly('wggesucht', await context.storageState());
    if (outcome.sent) return { status: 'sent', screenshot, sessionState };
    if (outcome.error) return { status: 'failed', error: `WG-Gesucht: ${outcome.error}`, screenshot, sessionState };
    // Pressed Send but saw no confirmation: it may have arrived. Never send again without the owner looking.
    return {
      status: 'needs_user',
      error: 'Send was pressed but WG-Gesucht showed no confirmation. Check your WG-Gesucht messages before sending again.',
      screenshot,
      sessionState,
    };
  } finally {
    await context?.close().catch(() => undefined);
    await browser.close();
  }
}

/**
 * After "Senden": WG-Gesucht opens the new conversation (the URL leaves /nachricht-senden/), or shows the
 * message in the thread, or fills the validation error box.
 */
async function waitForOutcome(page: Page, message: string): Promise<{ sent: boolean; error?: string }> {
  const snippet = message.trim().split('\n')[0]!.slice(0, 40);
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(1000);
    if (!page.url().includes('/nachricht-senden/')) return { sent: true };
    const error = page.locator(SELECTORS.error);
    if (await error.isVisible().catch(() => false)) {
      const text = (await error.innerText().catch(() => '')).trim();
      if (text) return { sent: false, error: text };
    }
    // Shown as a message bubble (not inside the textarea) and the box emptied.
    const box = await page.locator(SELECTORS.message).inputValue().catch(() => null);
    if (snippet && box === '' && (await page.getByText(snippet, { exact: false }).count()) > 0) return { sent: true };
  }
  return { sent: false };
}

async function debug(page: Page, options: WgApplyOptions, name: string): Promise<void> {
  if (!options.debugDir) return;
  await mkdir(options.debugDir, { recursive: true });
  const base = join(options.debugDir, `wggesucht-apply-${name}-${Date.now()}`);
  await writeFile(`${base}.html`, await page.content());
  await page.screenshot({ path: `${base}.png`, fullPage: true });
}
