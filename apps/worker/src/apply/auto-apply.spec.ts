import { autoApplyBlocker, type AutoApplyInput } from './auto-apply.js';

// F4.5: the auto-apply rules, one at a time.
const ok: AutoApplyInput = {
  autoApply: true,
  portal: 'wggesucht',
  autoApplySupported: true,
  score: 80,
  fallback: false,
  minScore: 70,
  alreadyApplied: false,
  fingerprintApplied: false,
  loggedIn: true,
  hasProfile: true,
};

describe('autoApplyBlocker (F4.5)', () => {
  it('sends when every rule holds, also exactly at the minimum score', () => {
    expect(autoApplyBlocker(ok)).toBeNull();
    expect(autoApplyBlocker({ ...ok, score: 70 })).toBeNull();
  });

  it.each([
    [{ autoApply: false }, 'auto-apply is off for this search'],
    [{ portal: 'kleinanzeigen', autoApplySupported: false }, 'the app does not send on kleinanzeigen by itself'],
    [{ portal: 'immoscout24' }, 'the app does not send on immoscout24 by itself'],
    [{ autoApplySupported: false }, 'the app does not send on wggesucht by itself'],
    [{ score: null }, 'no AI score (auto-apply needs ANTHROPIC_API_KEY)'],
    [{ fallback: true, score: 50, minScore: 40 }, 'the AI score failed (fallback score), so no automatic send'],
    [{ score: 69 }, 'score 69 is below the minimum 70'],
    [{ alreadyApplied: true }, 'already applied to this flat'],
    [{ fingerprintApplied: true }, 'already applied to the same flat on another portal'],
    [{ loggedIn: false }, 'not logged in on wggesucht'],
    [{ hasProfile: false }, 'the profile is empty'],
  ] as [Partial<AutoApplyInput>, string][])('%o → %s', (patch, reason) => {
    expect(autoApplyBlocker({ ...ok, ...patch })).toBe(reason);
  });
});
