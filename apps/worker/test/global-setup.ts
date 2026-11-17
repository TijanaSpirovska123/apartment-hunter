import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createPrismaClient } from '@apartment-hunter/db';

const FRESH_TEST_DB = /^apartment_hunter_test_\d+$/;

/**
 * Creates this run's own database (migrations only) and drops exactly that database afterwards.
 * Same approach as apps/api/test/global-setup.ts: the dev database is never touched.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const url = new URL(process.env.DB_TEST_DATABASE_URL ?? '');
  const name = url.pathname.slice(1);
  if (!FRESH_TEST_DB.test(name)) throw new Error(`Not a per-run test database: ${name}`);

  const admin = new URL(url);
  admin.pathname = '/postgres';
  const run = async (sql: string) => {
    const db = createPrismaClient(admin.toString());
    try {
      await db.$executeRawUnsafe(sql);
    } finally {
      await db.$disconnect();
    }
  };

  await run(`CREATE DATABASE "${name}"`);
  execSync('pnpm exec prisma migrate deploy', {
    cwd: resolve(import.meta.dirname, '../../../libs/db'),
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: 'pipe',
  });

  return () => run(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
}
