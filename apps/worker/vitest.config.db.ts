import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Database tests (`pnpm --filter @apartment-hunter/worker test:db`, needs `pnpm db:up`): each run creates
// its own apartment_hunter_test_<timestamp> database on the dev Postgres and drops it afterwards.
const rootEnv = resolve(import.meta.dirname, '../../.env');
if (!process.env.DATABASE_URL && existsSync(rootEnv)) process.loadEnvFile(rootEnv);
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set (copy .env.example to .env)');

const testDatabaseUrl = new URL(process.env.DATABASE_URL);
testDatabaseUrl.pathname = `/apartment_hunter_test_${Date.now()}`;
process.env.DB_TEST_DATABASE_URL = testDatabaseUrl.toString(); // read by test/global-setup.ts

export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.db-spec.ts'],
    globalSetup: ['./test/global-setup.ts'],
    env: { DATABASE_URL: testDatabaseUrl.toString() },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
