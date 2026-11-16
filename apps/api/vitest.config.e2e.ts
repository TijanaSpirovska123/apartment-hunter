import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// e2e tests run against a brand-new database per run, apartment_hunter_test_<timestamp>, on the dev
// Postgres (`pnpm db:up`). test/global-setup.ts creates it with the migrations + seed and drops only
// that database afterwards. The dev database is never written to.
const rootEnv = resolve(import.meta.dirname, '../../.env');
if (!process.env.DATABASE_URL && existsSync(rootEnv)) process.loadEnvFile(rootEnv);
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set (copy .env.example to .env)');

const testDatabaseUrl = new URL(process.env.DATABASE_URL);
testDatabaseUrl.pathname = `/apartment_hunter_test_${Date.now()}`;
process.env.E2E_DATABASE_URL = testDatabaseUrl.toString(); // read by test/global-setup.ts

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: ['./test/global-setup.ts'],
    env: {
      DATABASE_URL: testDatabaseUrl.toString(),
      COOKIE_SECURE: 'true',
      // Throwaway key and folder: the tests never touch real documents.
      APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      UPLOADS_DIR: mkdtempSync(resolve(tmpdir(), 'ah-e2e-uploads-')),
    },
    fileParallelism: false,
  },
});
