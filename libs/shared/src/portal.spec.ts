import { isPortal, PORTALS } from './portal.js';

describe('portal', () => {
  it('lists the five supported portals', () => {
    expect(PORTALS).toHaveLength(5);
  });

  it('recognises known portals only', () => {
    expect(isPortal('wggesucht')).toBe(true);
    expect(isPortal('craigslist')).toBe(false);
  });
});
