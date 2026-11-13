import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { minutes, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthService, type NewSession } from './auth.service.js';
import { CurrentUser, type AuthRequest, type AuthUser } from './current-user.decorator.js';
import { Public } from './public.decorator.js';
import { SESSION_COOKIE, sessionCookieOptions } from './session-token.js';

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));

export const signUpSchema = z.object({
  email,
  password: z.string().min(12, 'Use at least 12 characters').max(256),
});
export const signInSchema = z.object({ email, password: z.string().min(1).max(256) });
type Credentials = z.infer<typeof signInSchema>;

/** 10 attempts per 15 minutes per IP on sign-in and sign-up, against password guessing. */
const GUESS_LIMIT = { default: { limit: 10, ttl: minutes(15) } };

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Get('status')
  async status(): Promise<{ signUpOpen: boolean }> {
    return { signUpOpen: await this.auth.signUpOpen() };
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle(GUESS_LIMIT)
  @Post('sign-up')
  async signUp(
    @Body({ schema: signUpSchema }) body: Credentials,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthUser> {
    return this.startSession(res, await this.auth.signUp(body.email, body.password));
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle(GUESS_LIMIT)
  @Post('sign-in')
  @HttpCode(200)
  async signIn(
    @Body({ schema: signInSchema }) body: Credentials,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthUser> {
    return this.startSession(res, await this.auth.signIn(body.email, body.password));
  }

  @Post('sign-out')
  @HttpCode(204)
  async signOut(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response): Promise<void> {
    if (req.sessionId) await this.auth.signOut(req.sessionId);
    res.clearCookie(SESSION_COOKIE, sessionCookieOptions());
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser): AuthUser {
    return user;
  }

  private startSession(res: Response, session: NewSession): AuthUser {
    res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return session.user;
  }
}
