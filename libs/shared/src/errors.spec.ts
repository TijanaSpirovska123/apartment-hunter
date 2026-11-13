import { isPortalBlockedError, PortalBlockedError } from './errors.js';

describe('PortalBlockedError', () => {
  it('carries portal and reason', () => {
    const error = new PortalBlockedError('kleinanzeigen', 'captcha');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('PortalBlockedError');
    expect(error.portal).toBe('kleinanzeigen');
    expect(error.reason).toBe('captcha');
    expect(error.message).toBe('kleinanzeigen blocked: captcha');
  });

  it('is recognised by the type guard', () => {
    expect(isPortalBlockedError(new PortalBlockedError('immowelt', 'block page'))).toBe(true);
    expect(isPortalBlockedError(new Error('other'))).toBe(false);
  });
});
