import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PortalBlockedError, type NormalizedListing, type Portal } from '@apartment-hunter/shared';
import { chromium, type Page } from 'playwright';
import { assertNotBlockedStatus, blockReasonForPage } from './block.js';

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

/** What a listing card looks like on a portal's result page. */
export interface CardConfig {
  /** Card selectors, tried in order; the first that matches anything wins. */
  cards: string[];
  /** Link to the exposé inside the card. */
  link: string;
  /** Card attributes to copy, e.g. "data-id". */
  attrs?: string[];
  /** Named sub-elements whose visible text to copy (first match). */
  fields?: Record<string, string>;
  /** Named sub-elements whose visible texts to copy (all matches). */
  lists?: Record<string, string>;
  /** Elements to ignore when reading text, e.g. icon-font spans whose text is "map". */
  strip?: string;
}

/** One card as read from the page, before normalising. */
export interface RawCard {
  href: string | null;
  linkTitle: string | null;
  text: string;
  img: string | null;
  attrs: Record<string, string | null>;
  fields: Record<string, string | null>;
  lists: Record<string, string[]>;
}

// Runs inside the page. Kept as a plain string so the TypeScript loader cannot inject helpers
// that do not exist in the browser.
const EXTRACT_CARDS = `(cfg) => {
  const abs = (u) => { if (!u) return null; try { return new URL(u, location.href).href; } catch { return null; } };
  const visible = (el) => {
    if (!el) return null;
    if (!cfg.strip) return (el.innerText || el.textContent || '').trim();
    const copy = el.cloneNode(true);
    copy.querySelectorAll(cfg.strip).forEach((n) => n.remove());
    return (copy.textContent || '').replace(/\\s+/g, ' ').trim();
  };
  let cards = [];
  for (const selector of cfg.cards) {
    cards = Array.from(document.querySelectorAll(selector));
    if (cards.length > 0) break;
  }
  return cards.map((card) => {
    const link = card.matches(cfg.link) ? card : card.querySelector(cfg.link);
    const img = card.querySelector('img');
    const attrs = {};
    for (const name of cfg.attrs || []) attrs[name] = card.getAttribute(name);
    const fields = {};
    for (const [name, selector] of Object.entries(cfg.fields || {})) fields[name] = visible(card.querySelector(selector));
    const lists = {};
    for (const [name, selector] of Object.entries(cfg.lists || {})) {
      lists[name] = Array.from(card.querySelectorAll(selector)).map(visible).filter(Boolean);
    }
    return {
      href: link ? abs(link.getAttribute('href')) : null,
      linkTitle: link ? (link.getAttribute('title') || link.getAttribute('aria-label') || visible(link)) : null,
      text: visible(card) || '',
      // Lazy-loaded images keep a data: placeholder in src and the real URL in data-src.
      img: img ? abs(((img.getAttribute('src') || '').startsWith('data:') ? null : img.getAttribute('src')) || img.getAttribute('data-src')) : null,
      attrs,
      fields,
      lists,
    };
  });
}`;

/** Reads the listing cards from an already loaded page. */
export async function extractCards(page: Page, config: CardConfig): Promise<RawCard[]> {
  return (await page.evaluate(`(${EXTRACT_CARDS})(${JSON.stringify(config)})`)) as RawCard[];
}

export interface BrowserSearchOptions {
  /** Saves the page HTML and a screenshot here, for fixing selectors. */
  debugDir?: string;
}

/**
 * Opens a search page in headless Chromium and reads the listing cards.
 * Throws `PortalBlockedError` on a blocking status, or on an empty page that looks like a
 * captcha/block page. Never tries to solve or get around one.
 */
export async function readCards(
  portal: Portal,
  url: string,
  config: CardConfig,
  options: BrowserSearchOptions = {},
): Promise<RawCard[]> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      locale: 'de-DE',
      timezoneId: 'Europe/Berlin',
      userAgent: BROWSER_USER_AGENT,
      viewport: { width: 1366, height: 900 },
    });
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    assertNotBlockedStatus(portal, response?.status());

    await page.waitForSelector(config.cards.join(', '), { timeout: 15_000 }).catch(() => undefined);

    if (options.debugDir) {
      await mkdir(options.debugDir, { recursive: true });
      const base = join(options.debugDir, `${portal}-${Date.now()}`);
      await writeFile(`${base}.html`, await page.content());
      await page.screenshot({ path: `${base}.png`, fullPage: true });
    }

    const cards = await extractCards(page, config);
    if (cards.length === 0) {
      const reason = blockReasonForPage({
        title: await page.title(),
        text: await page.locator('body').innerText().catch(() => ''),
      });
      if (reason) throw new PortalBlockedError(portal, reason);
    }
    return cards;
  } finally {
    await browser.close();
  }
}

/** Drops nulls and repeated listings (promoted "TOP" slots show the same listing twice). */
export function uniqueListings(listings: (NormalizedListing | null)[]): NormalizedListing[] {
  const seen = new Set<string>();
  return listings.filter((listing): listing is NormalizedListing => {
    if (!listing || seen.has(listing.externalId)) return false;
    seen.add(listing.externalId);
    return true;
  });
}
