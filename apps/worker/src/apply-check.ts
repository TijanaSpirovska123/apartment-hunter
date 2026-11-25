// F4.3 dry run: `pnpm apply-check "<WG-Gesucht listing URL>"`. Opens the listing's "Nachricht senden"
// form with the saved login, fills in the message from the owner's profile (German template), saves a
// screenshot to apps/worker/.spike/ and stops. It NEVER presses "Senden".
import { resolve } from 'node:path';
import { createPrismaClient, decryptFile, loadEncryptionKey } from '@apartment-hunter/db';
import { startingMessage } from '@apartment-hunter/shared';
import { applyOnWgGesucht, wgContactUrl } from './connectors/wggesucht-apply.js';
import { loadRootEnv } from './env.js';

async function main(): Promise<number> {
  loadRootEnv();
  const url = process.argv[2];
  if (!url) {
    console.error('Usage: pnpm apply-check "<WG-Gesucht listing URL>"');
    return 2;
  }
  try {
    wgContactUrl(url);
  } catch (error) {
    console.error((error as Error).message);
    return 2;
  }

  const db = createPrismaClient();
  try {
    const account = await db.portalAccount.findFirst({
      where: { portal: 'wggesucht', sessionStateEnc: { not: null } },
      include: { user: { include: { profile: { include: { members: true } } } } },
    });
    if (!account?.sessionStateEnc) {
      console.error('No saved WG-Gesucht login. Run "pnpm portal-login wggesucht" first.');
      return 1;
    }
    const key = loadEncryptionKey();
    const p = account.user.profile;
    const listing = await db.listing.findFirst({ where: { portal: 'wggesucht', url } });
    const message = startingMessage(
      {
        displayName: p?.displayName ?? null,
        householdSize: p?.householdSize ?? null,
        occupation: p?.occupation ?? null,
        netIncomeEur: p?.netIncomeEur ?? null,
        moveInDate: p?.moveInDate ? p.moveInDate.toISOString().slice(0, 10) : null,
        pets: p?.pets ?? false,
        smoker: p?.smoker ?? false,
        aboutText: p?.aboutText ?? null,
        ownMessage: p?.ownMessage ?? null,
        members: p?.members ?? [],
      },
      { title: listing?.title ?? 'Ihre Wohnung', city: listing?.city ?? null, landlordType: listing?.landlordType ?? null },
    );

    const debugDir = resolve(import.meta.dirname, '../.spike');
    console.log(`Opening the WG-Gesucht form (dry run, nothing is sent): ${wgContactUrl(url)}`);
    const result = await applyOnWgGesucht(
      { portal: 'wggesucht', externalId: 'check', url, title: listing?.title ?? 'check' },
      {
        account: {
          username: account.username ?? '',
          sessionState: JSON.parse(decryptFile(Buffer.from(account.sessionStateEnc), key).toString('utf8')) as unknown,
        },
        message,
        documents: [],
      },
      { dryRun: true, debugDir },
    );
    if (result.sessionExpired) {
      console.error('The WG-Gesucht login has expired. Run "pnpm portal-login wggesucht" again.');
      return 1;
    }
    if (result.error?.startsWith('The listing is deactivated')) {
      console.error(`${result.error} Try another listing. Screenshots: ${debugDir}`);
      return 1;
    }
    if (result.error?.startsWith('Dry run')) {
      console.log(`OK: the form was found and filled; NOT sent. Screenshots: ${debugDir}`);
      return 0;
    }
    console.error(`Not OK: ${result.error ?? result.status}. Screenshots: ${debugDir}`);
    return 1;
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1]?.endsWith('apply-check.ts') || process.argv[1]?.endsWith('apply-check.js')) {
  process.exitCode = await main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    return 1;
  });
}
