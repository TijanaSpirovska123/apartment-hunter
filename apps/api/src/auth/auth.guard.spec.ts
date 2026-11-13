import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from './auth.guard.js';
import type { AuthService } from './auth.service.js';
import type { AuthRequest } from './current-user.decorator.js';

function contextFor(request: Partial<AuthRequest>): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('AuthGuard', () => {
  const user = { id: 'u1', email: 'owner@example.com' };
  const auth = { userForToken: vi.fn() };
  const reflector = new Reflector();
  const guard = new AuthGuard(reflector, auth as unknown as AuthService);

  beforeEach(() => {
    auth.userForToken.mockReset();
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
  });

  it('lets @Public() routes through without a cookie', async () => {
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(true);
    await expect(guard.canActivate(contextFor({ cookies: {} }))).resolves.toBe(true);
    expect(auth.userForToken).not.toHaveBeenCalled();
  });

  it('rejects a request without a session cookie', async () => {
    await expect(guard.canActivate(contextFor({ cookies: {} }))).rejects.toThrow(UnauthorizedException);
  });

  it('rejects an unknown or expired session', async () => {
    auth.userForToken.mockResolvedValue(null);
    await expect(guard.canActivate(contextFor({ cookies: { ah_session: 'stale' } }))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('attaches the user for a valid session', async () => {
    auth.userForToken.mockResolvedValue({ user, sessionId: 'hash' });
    const request: Partial<AuthRequest> = { cookies: { ah_session: 'token' } };
    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
    expect(request.user).toEqual(user);
    expect(request.sessionId).toBe('hash');
  });
});
