import { startupMessage } from './startup.js';

describe('startupMessage', () => {
  it('names the crawled portals', () => {
    expect(startupMessage()).toContain('immoscout24');
    expect(startupMessage()).toContain('wggesucht');
  });
});
