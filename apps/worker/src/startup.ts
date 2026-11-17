import { CRAWL_PORTALS } from '@apartment-hunter/shared';

/** Line logged when the worker boots. Match and apply jobs arrive in later features. */
export function startupMessage(): string {
  return `worker started — crawl scheduler for ${CRAWL_PORTALS.join(', ')}`;
}
