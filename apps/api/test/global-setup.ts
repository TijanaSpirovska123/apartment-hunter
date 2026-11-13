import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';

const FRESH_TEST_DB = /^apartment_hunter_test_\d+$/;

/**
 * Creates this run's own database (migrations + seed) and drops exactly that database afterwards.
 * Nothing that existed before the run is ever changed or deleted.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const url = new URL(process.env.E2E_DATABASE_URL ?? '');
  const name = url.pathname.slice(1);
  if (!FRESH_TEST_DB.test(name)) throw new Error(`Not a per-run test database: ${name}`);

  const admin = new URL(url);
  admin.pathname = '/postgres';
  const run = async (sql: string) => {
    const client = new pg.Client({ connectionString: admin.toString() });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  };

  await run(`CREATE DATABASE "${name}"`);
  const options = {
    cwd: resolve(import.meta.dirname, '../../../libs/db'),
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: 'pipe' as const,
  };
  execSync('pnpm exec prisma migrate deploy', options);
  execSync('pnpm exec prisma db seed', options);

  return () => run(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
}
