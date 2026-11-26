import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';

/** Shared by main.ts and the e2e tests, so both run the same app. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  // A portal login session (Playwright storageState, F1.5) can exceed Express's default 100 kB.
  (app as NestExpressApplication).useBodyParser('json', { limit: '2mb' });
  app.use(cookieParser());
  // Behind the Angular dev proxy (and Caddy later) the client IP for rate limiting comes from X-Forwarded-For.
  // On the VPS Caddy is another container, so production sets TRUST_PROXY=uniquelocal (docker-compose.prod.yml).
  app.getHttpAdapter().getInstance().set('trust proxy', process.env.TRUST_PROXY ?? 'loopback');
}
