import { PORTALS } from '@apartment-hunter/shared';

/** Line logged when the worker boots. Jobs (crawl, match, apply) arrive in later features. */
export function startupMessage(): string {
  return `worker started — idle, no jobs registered yet (portals: ${PORTALS.join(', ')})`;
}
