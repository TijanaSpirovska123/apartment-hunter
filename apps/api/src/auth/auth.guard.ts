import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService } from './auth.service.js';
import type { AuthRequest } from './current-user.decorator.js';
import { IS_PUBLIC } from './public.decorator.js';
import { SESSION_COOKIE } from './session-token.js';

/** Global guard: every /api route needs a valid session cookie unless it is marked @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()])) {
      return true;
    }
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const token: unknown = request.cookies?.[SESSION_COOKIE];
    const found = typeof token === 'string' && token !== '' ? await this.auth.userForToken(token) : null;
    if (!found) throw new UnauthorizedException();
    request.user = found.user;
    request.sessionId = found.sessionId;
    return true;
  }
}
