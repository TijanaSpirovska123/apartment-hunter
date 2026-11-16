import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';
import { findRepoRoot } from './repo-root.js';

// DATABASE_URL, APP_ENCRYPTION_KEY etc. from the repo-root .env in development;
// in production they come from the environment.
const root = findRepoRoot();
if (root && existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'));

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  console.log(`[api] listening on http://localhost:${port}/api`);
}
await bootstrap();
