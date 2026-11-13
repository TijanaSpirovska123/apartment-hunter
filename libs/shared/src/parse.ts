import type { NormalizedListing } from './listing.js';

type Input = string | number | null | undefined;

/**
 * Parses a number as written on German portals: "1.150", "1.150,50", "3,5", "850,-", "ca. 68 m²".
 * Both separators present → the last one is the decimal mark. Only one kind present → it is a
 * thousands separator if it repeats or is followed by exactly three digits, otherwise decimal.
 * Returns null when there is no number.
 */
export function parseGermanNumber(input: Input): number | null {
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  if (input == null) return null;

  const match = /\d[\d.,]*/.exec(input);
  if (!match) return null;
  const token = match[0].replace(/[.,]+$/, ''); // "850,-" → "850"

  const lastDot = token.lastIndexOf('.');
  const lastComma = token.lastIndexOf(',');
  let normalized: string;

  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastComma > lastDot ? ',' : '.';
    const thousands = decimal === ',' ? '.' : ',';
    normalized = token.split(thousands).join('').replace(decimal, '.');
  } else if (lastDot >= 0 || lastComma >= 0) {
    const parts = token.split(lastDot >= 0 ? '.' : ',');
    const isThousands = parts.length > 2 || parts[1].length === 3;
    normalized = isThousands ? parts.join('') : parts.join('.');
  } else {
    normalized = token;
  }

  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/** "1.150 €" → 1150, "1.150,50 €" → 1150.5 */
export const parseEuro = (input: Input): number | null => parseGermanNumber(input);

/** "3,5" → 3.5, "2 Zimmer" → 2 */
export const parseRooms = (input: Input): number | null => parseGermanNumber(input);

/** "68,5 m²" → 68.5 */
export const parseM2 = (input: Input): number | null => parseGermanNumber(input);

const STARTS_WITH_ZIP = /^\d{5}\b/;

/** Street part of an address, normalised so the same flat matches across portals. */
export function normalizeStreet(address: string | null | undefined): string {
  if (!address) return '';
  const street = address
    .split(',')
    .map((part) => part.trim())
    .find((part) => part !== '' && !STARTS_WITH_ZIP.test(part));
  if (!street) return '';

  return street
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/strasse\b|str\./g, 'str')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Identifies the same flat listed on several portals: normalised street + zip + m² + warm rent
 * (m² and rent rounded to whole numbers), e.g. "hauptstr5|79098|68|1150".
 * Returns null when zip, m² or warm rent is missing: the rest is too weak to skip an application on.
 * The street may be empty, since many portals hide it.
 */
export function makeFingerprint(
  listing: Pick<NormalizedListing, 'address' | 'zip' | 'm2' | 'warmRentEur'>,
): string | null {
  const zip = listing.zip?.trim();
  if (!zip || listing.m2 == null || listing.warmRentEur == null) return null;

  return [
    normalizeStreet(listing.address),
    zip,
    Math.round(listing.m2),
    Math.round(listing.warmRentEur),
  ].join('|');
}
