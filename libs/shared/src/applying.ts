import type { Portal } from './portal.js';

/**
 * F4.2: portals the app can send applications on (each needs its own form script). Empty until the first
 * one is built: WG-Gesucht (F4.3), then ImmoScout24 (F4.4, one-tap only).
 */
export const APPLY_PORTALS: readonly Portal[] = ['wggesucht'];

export function canApplyOn(portal: string): portal is Portal {
  return (APPLY_PORTALS as readonly string[]).includes(portal);
}

/** Ground rule (CLAUDE.md): at most 10 applications per hour, across all portals. */
export const MAX_SENDS_PER_HOUR = 10;

/** `settings` key of the kill switch: `true` stops every send until it is switched back. */
export const APPLYING_PAUSED_KEY = 'applying_paused';

/** Application statuses. `queued` waits for the worker; `sending` is being sent right now. */
export type ApplicationStatus = 'draft' | 'queued' | 'sending' | 'sent' | 'failed' | 'needs_user';
