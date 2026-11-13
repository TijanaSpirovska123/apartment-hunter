import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';

/** Shared by main.ts and the e2e tests, so both run the same app. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  // Behind the Angular dev proxy (and Caddy later) the client IP for rate limiting comes from X-Forwarded-For.
  app.getHttpAdapter().getInstance().set('trust proxy', 'loopback');
}
