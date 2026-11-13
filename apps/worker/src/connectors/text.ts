import { parseEuro, parseGermanNumber } from '@apartment-hunter/shared';

// Pure helpers that pull facts out of the free text on a listing card.

const EURO = /(\d[\d.]*(?:,\d{1,2})?)\s*(?:,-\s*)?(?:€|EUR\b)/;
const M2 = /(\d[\d.]*(?:,\d{1,2})?)\s*m(?:²|2(?!\d))/;
const ROOMS = /(\d{1,2}(?:[.,]5)?)\s*-?\s*(?:Zimmer|Zi\.|Zi(?![a-zäöü]))/i;
const DATE = /(\d{2})\.(\d{2})\.(\d{4})/;
const ZIP = /\b(\d{5})\b/;

type Text = string | null | undefined;

/** First euro amount, e.g. "Kaltmiete 1.150 €" → 1150. */
export function findEuro(text: Text): number | null {
  const match = text ? EURO.exec(text) : null;
  return match ? parseEuro(match[1]) : null;
}

/** First area, e.g. "3 Zi. · 68,5 m²" → 68.5. */
export function findM2(text: Text): number | null {
  const match = text ? M2.exec(text) : null;
  return match ? parseGermanNumber(match[1]) : null;
}

/** First room count, e.g. "3,5-Zimmer-Wohnung" → 3.5, "2 Zi." → 2. */
export function findRooms(text: Text): number | null {
  const match = text ? ROOMS.exec(text) : null;
  return match ? parseGermanNumber(match[1]) : null;
}

/** First German date as ISO, e.g. "frei ab 01.12.2026" → "2026-12-01". */
export function findGermanDate(text: Text): string | null {
  const match = text ? DATE.exec(text) : null;
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null;
}

/** First five-digit German postcode. */
export function findZip(text: Text): string | null {
  const match = text ? ZIP.exec(text) : null;
  return match ? match[1] : null;
}

/** Collapses whitespace; empty → null. */
export function clean(text: Text): string | null {
  const value = text?.replace(/\s+/g, ' ').trim();
  return value ? value : null;
}
