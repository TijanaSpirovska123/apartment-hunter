import type { NormalizedListing } from './listing.js';
import type { Portal } from './portal.js';

export interface SearchParams {
  /** The portal's own search URL (sorted by newest), as pasted by the owner. */
  searchUrl: string;
}

/**
 * A portal login the owner created by hand. Passed decrypted at call time only:
 * never log it, never return it from the API.
 */
export interface PortalAccountCredentials {
  username: string;
  password?: string;
  /** Saved Playwright storageState, if a previous session exists. */
  sessionState?: unknown;
}

export interface LoginResult {
  /** Fresh Playwright storageState to store (encrypted) for the next call. */
  sessionState: unknown;
}

export interface ApplicationDocument {
  filename: string;
  mime: string;
  /** Decrypted file bytes; only ever handed to the portal's own form. */
  data: Uint8Array;
}

export interface ApplicationRequest {
  account: PortalAccountCredentials;
  message: string;
  documents: ApplicationDocument[];
}

export type ApplyStatus = 'sent' | 'needs_user' | 'failed';

export interface ApplyResult {
  status: ApplyStatus;
  error?: string;
  /** PNG of the confirmation (or failure) page. */
  screenshot?: Uint8Array;
  /** The portal showed its login page: the saved session has expired (account → needs_login). */
  sessionExpired?: boolean;
  /** The browser's cookies after the send (refreshed tokens), to store instead of the old session. */
  sessionState?: unknown;
}

/** One implementation per portal. The connectors themselves arrive in F0.3. */
export interface PortalConnector {
  readonly portal: Portal;
  /** Whether fully automatic applying is allowed on this portal. */
  readonly autoApplySupported: boolean;

  /**
   * Returns the newest listings for the search.
   * @throws PortalBlockedError on a captcha or block page, instead of returning [].
   */
  search(params: SearchParams): Promise<NormalizedListing[]>;

  login?(account: PortalAccountCredentials): Promise<LoginResult>;

  apply?(listing: NormalizedListing, application: ApplicationRequest): Promise<ApplyResult>;
}
