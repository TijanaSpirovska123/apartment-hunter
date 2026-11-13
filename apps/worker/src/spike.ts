import { isPortal, isPortalBlockedError, PORTALS, type Portal } from '@apartment-hunter/shared';
import { createConnector } from './connectors/index.js';

// F0.3 spike: `pnpm spike <portal> <searchUrl> [--debug]` prints the 20 newest listings as JSON.
// Exit codes (used by the F0.4 soak test): 0 listings found, 1 error, 2 blocked, 3 no listings.

const LIMIT = 20;
const DEBUG_DIR = '.spike';

export interface SpikeArgs {
  portal: Portal;
  searchUrl: string;
  debug: boolean;
  raw: boolean;
}

export function parseSpikeArgs(argv: string[]): SpikeArgs {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const [portal, searchUrl] = argv.filter((a) => !a.startsWith('--') && a !== '');
  if (!portal || !searchUrl || !isPortal(portal)) {
    throw new Error(
      `Usage: pnpm spike <portal> "<searchUrl>" [--debug] [--raw]\n  portals: ${PORTALS.join(', ')}`,
    );
  }
  return { portal, searchUrl, debug: flags.has('--debug'), raw: flags.has('--raw') };
}

async function main(): Promise<number> {
  let args: SpikeArgs;
  try {
    args = parseSpikeArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }

  const connector = createConnector(args.portal, args.debug ? { debugDir: DEBUG_DIR } : {});
  const started = Date.now();
  try {
    const listings = (await connector.search({ searchUrl: args.searchUrl })).slice(0, LIMIT);
    const output = args.raw ? listings : listings.map(({ raw: _raw, ...rest }) => rest);
    console.log(JSON.stringify(output, null, 2));
    console.error(`[spike] ${args.portal}: ${listings.length} listings in ${Date.now() - started} ms`);
    if (listings.length === 0) {
      console.error('[spike] no listings parsed: empty search or changed page layout (try --debug)');
      return 3;
    }
    return 0;
  } catch (error) {
    if (isPortalBlockedError(error)) {
      console.error(`[spike] BLOCKED ${error.portal}: ${error.reason}. Stop and check by hand; do not retry.`);
      return 2;
    }
    console.error(`[spike] ${args.portal} failed: ${(error as Error).message}`);
    return 1;
  }
}

if (process.argv[1]?.endsWith('spike.ts') || process.argv[1]?.endsWith('spike.js')) {
  process.exitCode = await main();
}
