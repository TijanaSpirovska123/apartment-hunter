import { isPortal, PORTALS } from './portal.js';

describe('portal', () => {
  it('lists the five big portals and the Phase 2b sites', () => {
    expect(PORTALS).toHaveLength(9);
    expect(PORTALS).toContain('immosuchmaschine');
    expect(PORTALS).toContain('ohnemakler');
    expect(PORTALS).toContain('vonovia');
    expect(PORTALS).toContain('immobilienmarkt1a');
  });

  it('recognises known portals only', () => {
    expect(isPortal('wggesucht')).toBe(true);
    expect(isPortal('craigslist')).toBe(false);
  });
});
