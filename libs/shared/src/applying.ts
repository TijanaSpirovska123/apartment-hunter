import type { Portal } from './portal.js';

/**
 * F4.2: portals the app can send applications on (each needs its own form script): WG-Gesucht (F4.3).
 * Every other portal is sent by hand (F4.4). Kleinanzeigen too (owner's decision, 2026-11-25): no sender, since
 * Kleinanzeigen blocks whole IP ranges it finds suspicious (seen on the owner's login) and its bot detection could
 * get the account flagged.
 */
export const APPLY_PORTALS: readonly Portal[] = ['wggesucht'];

export function canApplyOn(portal: string): portal is Portal {
  return (APPLY_PORTALS as readonly string[]).includes(portal);
}

/** Why a portal is sent by hand. ImmoScout24 answers the app's browser with HTTP 401 "Ich bin kein Roboter". */
const HAND_SEND_WHY: Partial<Record<Portal, string>> = {
  immoscout24: 'ImmoScout24 blocks automated browsers, so you send this one yourself.',
  kleinanzeigen: 'Kleinanzeigen is sent by hand, so the app never risks your account there: send it in the landlord chat yourself.',
  immosuchmaschine: 'immosuchmaschine.de only links to the flat on its own site, so you send this one yourself there.',
  ohnemakler: 'The app has no sender for ohne-makler.net, so you contact the landlord yourself there.',
  vonovia: 'The app has no sender for Vonovia, so you use the contact form on its site yourself.',
  immobilienmarkt1a: 'The app has no sender for 1a-immobilienmarkt.de, so you use the contact form on the exposé yourself.',
};

/**
 * F4.4: on portals without a sender the owner sends by hand ("Copy & open", then "Mark as sent").
 * Bot protection is never worked around.
 */
export function handSendReason(portal: string): string {
  const why = HAND_SEND_WHY[portal as Portal] ?? `The app cannot send on ${portal} yet.`;
  return `${why} Copy the message, send it on the portal, then press "Mark as sent".`;
}

/** Ground rule (CLAUDE.md): at most 10 applications per hour, across all portals. */
export const MAX_SENDS_PER_HOUR = 10;

/** `settings` key of the kill switch: `true` stops every send until it is switched back. */
export const APPLYING_PAUSED_KEY = 'applying_paused';

/** Application statuses. `queued` waits for the worker; `sending` is being sent right now. */
export type ApplicationStatus = 'draft' | 'queued' | 'sending' | 'sent' | 'failed' | 'needs_user';
