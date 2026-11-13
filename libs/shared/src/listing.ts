import type { Portal } from './portal.js';

export type LandlordType = 'private' | 'commercial';

/**
 * A listing as returned by a connector, mirroring the `listings` table in docs/PLAN.md.
 * DB-managed columns (id, fingerprint, first_seen_at, last_seen_at, gone_at) are not part of it;
 * the fingerprint is computed at ingest with `makeFingerprint`.
 * Anything a portal may not show is optional and may be null.
 */
export interface NormalizedListing {
  portal: Portal;
  /** The portal's own id; unique together with `portal`. */
  externalId: string;
  url: string;
  title: string;

  /** Address as shown, e.g. "Hauptstraße 5, 79098 Freiburg". Often missing the street. */
  address?: string | null;
  zip?: string | null;
  city?: string | null;
  lat?: number | null;
  lng?: number | null;

  rooms?: number | null;
  m2?: number | null;
  coldRentEur?: number | null;
  warmRentEur?: number | null;
  depositEur?: number | null;
  /** ISO date `YYYY-MM-DD`. */
  availableFrom?: string | null;
  landlordType?: LandlordType | null;

  description?: string | null;
  imageUrls?: string[];
  /** The portal's original payload, kept for debugging and re-parsing. */
  raw?: unknown;
}
