import { startupMessage } from './startup.js';

describe('startupMessage', () => {
  it('mentions every portal from the shared lib', () => {
    expect(startupMessage()).toContain('immoscout24');
    expect(startupMessage()).toContain('wggesucht');
  });
});
