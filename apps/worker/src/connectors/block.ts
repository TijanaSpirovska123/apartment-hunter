import { PortalBlockedError, type Portal } from '@apartment-hunter/shared';

const BLOCK_STATUSES = new Set([401, 403, 429]);

// Checked against the page title and visible text only (never raw HTML: normal pages embed
// reCAPTCHA scripts), and only when no listings were found.
const MARKERS: [RegExp, string][] = [
  [/captcha/i, 'captcha'],
  [/ich bin kein roboter|i'?m not a robot|bist du ein mensch|sind sie ein mensch|are you (a )?human/i, 'robot check'],
  [/zugriff (verweigert|blockiert|gesperrt)|access denied|request blocked|you have been blocked/i, 'block page'],
  [/ungewöhnlich\w* (aktivität|datenverkehr|zugriff)|unusual (traffic|activity)/i, 'unusual traffic'],
  [/just a moment|checking your browser|überprüfung ihres browsers/i, 'browser challenge'],
];

export function blockReasonForStatus(status: number | undefined): string | null {
  return status !== undefined && BLOCK_STATUSES.has(status) ? `HTTP ${status}` : null;
}

export function blockReasonForPage(page: { title?: string | null; text?: string | null }): string | null {
  const haystack = `${page.title ?? ''}\n${(page.text ?? '').slice(0, 20_000)}`;
  return MARKERS.find(([pattern]) => pattern.test(haystack))?.[1] ?? null;
}

/** Throws `PortalBlockedError` for a blocking status code. Never retries or works around it. */
export function assertNotBlockedStatus(portal: Portal, status: number | undefined): void {
  const reason = blockReasonForStatus(status);
  if (reason) throw new PortalBlockedError(portal, reason);
}

const HOSTS: Record<Portal, string> = {
  immoscout24: 'immobilienscout24.de',
  immowelt: 'immowelt.de',
  immonet: 'immonet.de',
  kleinanzeigen: 'kleinanzeigen.de',
  wggesucht: 'wg-gesucht.de',
  immosuchmaschine: 'immosuchmaschine.de',
  ohnemakler: 'ohne-makler.net',
  vonovia: 'vonovia.de',
  immobilienmarkt1a: '1a-immobilienmarkt.de',
};

/** Rejects a search URL that belongs to another site. */
export function assertPortalUrl(portal: Portal, searchUrl: string): URL {
  let url: URL;
  try {
    // URLs never contain whitespace; a pasted URL wrapped over two lines does.
    url = new URL(searchUrl.replace(/\s+/g, ''));
  } catch {
    throw new Error(`Not a valid URL: ${searchUrl}`);
  }
  const host = HOSTS[portal];
  if (url.hostname !== host && !url.hostname.endsWith(`.${host}`)) {
    throw new Error(`${portal} search URL must be on ${host}, got ${url.hostname}`);
  }
  return url;
}
