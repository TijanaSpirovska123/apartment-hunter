import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  PortalBlockedError,
  type NormalizedListing,
  type PortalConnector,
  type SearchParams,
} from '@apartment-hunter/shared';
import { chromium } from 'playwright';
import { assertNotBlockedStatus, assertPortalUrl, blockReasonForPage } from './block.js';
import { BROWSER_USER_AGENT, uniqueListings, type BrowserSearchOptions } from './browser.js';
import { clean } from './text.js';

// F2.11: Vonovia, Germany's biggest landlord. Its search page (/zuhause-finden/immobilien?…&latitude=…&longitude=…
// &perimeter=<km>&orderBy=date_asc; "date_asc" is the site's "neuste zuerst") loads the flats from its own
// `/api/real-estate/list` (15 per page, with a short-lived search token the page fetches itself). The connector
// opens the page like a visitor and reads that response; it never calls the API on its own. Spike 2026-11-25.
// The order is not reliably "newest first" (the "date_asc" list comes back by property id), so every page of the
// result is read, by pressing the page's own "next" button at a calm pace, up to MAX_PAGES; what is new is decided
// by the ingest (F2.2) as for every portal.

/** At most this many result pages (15 flats each) per crawl. */
export const VONOVIA_MAX_PAGES = 8;
const PAGE_PAUSE_MS = 2_000;

/** One flat as the page receives it. */
export interface VonoviaItem {
  wrk_id?: string;
  titel?: string;
  strasse?: string;
  plz?: string;
  ort?: string;
  preis?: number;
  groesse?: number;
  anzahl_zimmer?: number;
  preview_img_url?: string;
  imageUrls?: string[];
  slug?: string;
  vermarktungsart_miete?: string;
  lat?: number;
  lng?: number;
}

const round2 = (n: number | undefined): number | null =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;

/** "Leipzig OT Gohlis-Nord" → "Leipzig" (OT = Ortsteil). */
export function vonoviaTown(ort: string | undefined): string | null {
  return clean(ort?.split(/\s+OT\s+/)[0]);
}

/** The listed "preis" is the cold rent (the page labels it "Kaltmiete"). */
export function normalizeVonovia(item: VonoviaItem): NormalizedListing | null {
  const externalId = item.wrk_id;
  if (!externalId || !/^\d+$/.test(externalId) || !item.slug) return null;
  if (item.vermarktungsart_miete !== undefined && item.vermarktungsart_miete !== '1') return null;

  const zip = /^\d{5}$/.test(item.plz ?? '') ? item.plz! : null;
  const place = clean([zip, clean(item.ort)].filter(Boolean).join(' '));
  return {
    portal: 'vonovia',
    externalId,
    url: `https://www.vonovia.de/zuhause-finden/immobilien/${encodeURIComponent(item.slug)}`,
    title: clean(item.titel) ?? 'Vonovia',
    address: clean([clean(item.strasse), place].filter(Boolean).join(', ')),
    zip,
    city: vonoviaTown(item.ort),
    lat: typeof item.lat === 'number' ? item.lat : null,
    lng: typeof item.lng === 'number' ? item.lng : null,
    rooms: round2(item.anzahl_zimmer),
    m2: round2(item.groesse),
    coldRentEur: round2(item.preis),
    landlordType: 'commercial',
    // The last pictures are Vonovia adverts ("CAMP-…"), not the flat.
    imageUrls: (item.imageUrls?.length ? item.imageUrls : item.preview_img_url ? [item.preview_img_url] : []).filter(
      (u) => !/\/CAMP-/.test(u),
    ),
    raw: item,
  };
}

/** The `offset` of a list request (0 when missing). */
export function listOffset(url: string): number {
  try {
    return Number(new URL(url).searchParams.get('offset')) || 0;
  } catch {
    return 0;
  }
}

/** The flats of one `/api/real-estate/list` answer. */
export function parseVonoviaList(body: unknown): VonoviaItem[] {
  const results = (body as { results?: unknown } | null)?.results;
  return Array.isArray(results) ? (results as VonoviaItem[]) : [];
}

export class VonoviaConnector implements PortalConnector {
  readonly portal = 'vonovia' as const;
  /** Vonovia's contact form is reached by hand (F4.4 Copy & open). */
  readonly autoApplySupported = false;

  constructor(private readonly options: BrowserSearchOptions = {}) {}

  async search({ searchUrl }: SearchParams): Promise<NormalizedListing[]> {
    assertPortalUrl(this.portal, searchUrl);
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({
        locale: 'de-DE',
        timezoneId: 'Europe/Berlin',
        userAgent: BROWSER_USER_AGENT,
        viewport: { width: 1366, height: 900 },
      });
      const page = await context.newPage();
      // The page asks for the list once it has its search token; the first answer is the one shown.
      const list = page
        .waitForResponse((r) => r.url().includes('/api/real-estate/list') && r.request().method() === 'GET', {
          timeout: 30_000,
        })
        .catch(() => null);
      const response = await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      assertNotBlockedStatus(this.portal, response?.status());
      const answer = await list;

      if (this.options.debugDir) {
        await mkdir(this.options.debugDir, { recursive: true });
        const base = join(this.options.debugDir, `${this.portal}-${Date.now()}`);
        await writeFile(`${base}.html`, await page.content());
        await page.screenshot({ path: `${base}.png`, fullPage: true });
      }

      if (!answer) {
        const reason = blockReasonForPage({
          title: await page.title(),
          text: await page.locator('body').innerText().catch(() => ''),
        });
        if (reason) throw new PortalBlockedError(this.portal, reason);
        if (page.url().includes('/wartungsarbeiten')) throw new Error('Vonovia is down for maintenance');
        throw new Error('Vonovia: the page did not load its list of flats');
      }
      const items: VonoviaItem[] = [];
      let current = answer;
      for (let pageNo = 1; ; pageNo++) {
        assertNotBlockedStatus(this.portal, current.status());
        if (!current.ok()) throw new Error(`Vonovia list answered HTTP ${current.status()}`);
        items.push(...parseVonoviaList(await current.json()));

        if (pageNo >= VONOVIA_MAX_PAGES) break;
        // The pagination is drawn after the list arrives; the pause also keeps a calm pace between pages.
        await page.waitForTimeout(PAGE_PAUSE_MS);
        const next = page.locator('.pagination.show a.next:not(.disabled)');
        if ((await next.count()) === 0) break;
        // The page repeats the first call with offset=0; the next page is the first answer with a larger offset.
        const after = listOffset(current.url());
        const following = page.waitForResponse(
          (r) => r.url().includes('/api/real-estate/list') && listOffset(r.url()) > after,
          { timeout: 30_000 },
        );
        await next.first().click();
        current = await following;
      }
      return uniqueListings(items.map(normalizeVonovia));
    } finally {
      await browser.close();
    }
  }
}
