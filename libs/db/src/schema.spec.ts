import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The invariants from CLAUDE.md, checked against the SQL that `prisma migrate deploy` runs.
const sql = readFileSync(resolve(import.meta.dirname, '../prisma/migrations/20261113120000_init/migration.sql'), 'utf8');

describe('init migration', () => {
  it.each([
    'users',
    'applicant_profiles',
    'applicant_members',
    'documents',
    'portal_accounts',
    'searches',
    'listings',
    'listing_matches',
    'applications',
    'notifications',
    'crawl_runs',
  ])('creates table %s', (table) => expect(sql).toContain(`CREATE TABLE "${table}"`));

  it('makes a listing new only once per portal', () => {
    expect(sql).toContain('ON "listings"("portal", "external_id")');
  });

  it('allows one application per user and listing', () => {
    expect(sql).toContain('ON "applications"("user_id", "listing_id")');
  });

  it('enables citext before using it for e-mails', () => {
    expect(sql.indexOf('CREATE EXTENSION IF NOT EXISTS citext')).toBeLessThan(sql.indexOf('CITEXT'));
  });

  it('defaults a search to the 4-minute check interval and min score 70', () => {
    expect(sql).toMatch(/"check_interval" TEXT NOT NULL DEFAULT '4min'/);
    expect(sql).toMatch(/"min_score" INTEGER NOT NULL DEFAULT 70/);
  });
});
