import type { Portal } from './portal.js';

/**
 * Thrown by a connector when the portal shows a captcha, block page or login wall.
 * Never try to solve or bypass it: the caller pauses the portal and notifies the owner.
 */
export class PortalBlockedError extends Error {
  override readonly name = 'PortalBlockedError';

  constructor(
    readonly portal: Portal,
    readonly reason: string,
  ) {
    super(`${portal} blocked: ${reason}`);
  }
}

export function isPortalBlockedError(error: unknown): error is PortalBlockedError {
  return error instanceof PortalBlockedError;
}
