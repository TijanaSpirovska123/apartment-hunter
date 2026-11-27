import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma.service.js';
import type { AuthUser } from './current-user.decorator.js';
import { hashPassword, verifyPassword } from './password.js';
import { hashSessionToken, newSessionToken, SESSION_TTL_MS } from './session-token.js';

export interface NewSession {
  token: string;
  expiresAt: Date;
  user: AuthUser;
}

// Accounts whose hash starts with "!" cannot log in (the seeded demo user) and do not close sign-up.
const REAL_ACCOUNTS = { NOT: { passwordHash: { startsWith: '!' } } };

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Anyone may create an account (owner's decision, 2026-11-27: several users). SIGN_UP=closed on the server
   * closes it again once the first account exists.
   */
  async signUpOpen(): Promise<boolean> {
    if (process.env.SIGN_UP !== 'closed') return true;
    return (await this.prisma.db.user.count({ where: REAL_ACCOUNTS })) === 0;
  }

  async signUp(email: string, password: string): Promise<NewSession> {
    const passwordHash = await hashPassword(password);
    const user = await this.prisma.db.$transaction(
      async (tx) => {
        if (process.env.SIGN_UP === 'closed' && (await tx.user.count({ where: REAL_ACCOUNTS })) > 0) {
          throw new ForbiddenException('Sign-up is closed');
        }
        if (await tx.user.findUnique({ where: { email } })) throw new ConflictException('E-mail already in use');
        return tx.user.create({ data: { email, passwordHash }, select: { id: true, email: true } });
      },
      { isolationLevel: 'Serializable' },
    );
    return this.createSession(user);
  }

  async signIn(email: string, password: string): Promise<NewSession> {
    const user = await this.prisma.db.user.findUnique({ where: { email } });
    // Same message whether the e-mail or the password is wrong.
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new UnauthorizedException('Wrong e-mail or password');
    }
    return this.createSession({ id: user.id, email: user.email });
  }

  async signOut(sessionId: string): Promise<void> {
    await this.prisma.db.session.deleteMany({ where: { id: sessionId } });
  }

  /** The user behind a cookie token, or null when it is unknown or expired. */
  async userForToken(token: string): Promise<{ user: AuthUser; sessionId: string } | null> {
    const sessionId = hashSessionToken(token);
    const session = await this.prisma.db.session.findUnique({
      where: { id: sessionId },
      include: { user: { select: { id: true, email: true } } },
    });
    if (!session) return null;
    if (session.expiresAt.getTime() <= Date.now()) {
      await this.signOut(sessionId);
      return null;
    }
    return { user: session.user, sessionId };
  }

  private async createSession(user: AuthUser): Promise<NewSession> {
    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.prisma.db.session.create({ data: { id: hashSessionToken(token), userId: user.id, expiresAt } });
    return { token, expiresAt, user };
  }
}
