import { canApplyOn, handSendReason } from './applying.js';

describe('applying', () => {
  it('sends only on WG-Gesucht; Kleinanzeigen is sent by hand (owner, 2026-11-25)', () => {
    expect(canApplyOn('wggesucht')).toBe(true);
    expect(canApplyOn('kleinanzeigen')).toBe(false);
    expect(canApplyOn('immoscout24')).toBe(false);
  });

  it('explains why a portal is sent by hand and how', () => {
    expect(handSendReason('kleinanzeigen')).toContain('Kleinanzeigen is sent by hand');
    expect(handSendReason('immoscout24')).toContain('ImmoScout24 blocks automated browsers');
    expect(handSendReason('somewhere')).toContain('The app cannot send on somewhere yet.');
    expect(handSendReason('vonovia')).toMatch(/press "Mark as sent"\.$/);
  });
});
