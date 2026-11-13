import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';

// DATABASE_URL etc. from the repo-root .env in development; in production they come from the environment.
// Runs from src/ (tsx) or dist/src/ (build), so walk up to the folder with pnpm-workspace.yaml.
for (let dir = import.meta.dirname; dir !== resolve(dir, '..'); dir = resolve(dir, '..')) {
  if (existsSync(resolve(dir, 'pnpm-workspace.yaml'))) {
    if (existsSync(resolve(dir, '.env'))) process.loadEnvFile(resolve(dir, '.env'));
    break;
  }
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  console.log(`[api] listening on http://localhost:${port}/api`);
}
await bootstrap();
