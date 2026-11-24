import { isPortal, PORTALS } from './portal.js';

describe('portal', () => {
  it('lists the five big portals and the Phase 2b sites', () => {
    expect(PORTALS).toHaveLength(6);
    expect(PORTALS).toContain('immosuchmaschine');
  });

  it('recognises known portals only', () => {
    expect(isPortal('wggesucht')).toBe(true);
    expect(isPortal('craigslist')).toBe(false);
  });
});
