import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** The monorepo root (the folder with pnpm-workspace.yaml), found from src/ or dist/src/. */
export function findRepoRoot(from = import.meta.dirname): string | null {
  for (let dir = from; dir !== resolve(dir, '..'); dir = resolve(dir, '..')) {
    if (existsSync(resolve(dir, 'pnpm-workspace.yaml'))) return dir;
  }
  return null;
}
