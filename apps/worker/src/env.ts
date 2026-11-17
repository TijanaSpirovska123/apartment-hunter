import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** The monorepo root (the folder with pnpm-workspace.yaml), found from src/ or dist/. */
export function findRepoRoot(from = import.meta.dirname): string | null {
  for (let dir = from; dir !== resolve(dir, '..'); dir = resolve(dir, '..')) {
    if (existsSync(resolve(dir, 'pnpm-workspace.yaml'))) return dir;
  }
  return null;
}

/** DATABASE_URL etc. from the repo-root .env in development; in production they come from the environment. */
export function loadRootEnv(): void {
  const root = findRepoRoot();
  const file = root ? resolve(root, '.env') : null;
  if (file && existsSync(file)) process.loadEnvFile(file);
}
