import { Injectable, NotFoundException } from '@nestjs/common';
import type { Portal } from '@apartment-hunter/shared';
import { encryptFile, loadEncryptionKey } from '../crypto/file-crypto.js';
import { PrismaService } from '../prisma.service.js';

export type PortalAccountStatus = 'ok' | 'needs_login' | 'blocked';

/** What the API returns: never the password or the session itself, only whether one is stored. */
export interface PortalAccountDto {
  portal: Portal;
  username: string | null;
  hasPassword: boolean;
  hasSession: boolean;
  status: PortalAccountStatus;
  lastOkAt: string | null;
}

/** A Playwright storageState: the portal's cookies and localStorage after a manual login. */
export interface StorageState {
  cookies: Record<string, unknown>[];
  origins: { origin: string; localStorage: { name: string; value: string }[] }[];
}

type Row = Awaited<ReturnType<PrismaService['db']['portalAccount']['findFirstOrThrow']>>;

/** AES-256-GCM, same format as the documents on disk ("AHE1" | IV | tag | ciphertext). */
const encrypt = (text: string) => new Uint8Array(encryptFile(Buffer.from(text, 'utf8'), loadEncryptionKey()));

@Injectable()
export class PortalAccountsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<PortalAccountDto[]> {
    const rows = await this.prisma.db.portalAccount.findMany({ where: { userId }, orderBy: { portal: 'asc' } });
    return rows.map(toDto);
  }

  /** Saves the username; the password only when one is given, so it can be left untouched. */
  async saveCredentials(userId: string, portal: Portal, username: string, password?: string): Promise<PortalAccountDto> {
    const data = { username, ...(password ? { passwordEnc: encrypt(password) } : {}) };
    const row = await this.prisma.db.portalAccount.upsert({
      where: { userId_portal: { userId, portal } },
      update: data,
      create: { userId, portal, ...data },
    });
    return toDto(row);
  }

  /** Stores the session from `pnpm portal-login`; the account is logged in from now on. */
  async saveSession(userId: string, portal: Portal, state: StorageState): Promise<PortalAccountDto> {
    const data = { sessionStateEnc: encrypt(JSON.stringify(state)), status: 'ok', lastOkAt: new Date() };
    const row = await this.prisma.db.portalAccount.upsert({
      where: { userId_portal: { userId, portal } },
      update: data,
      create: { userId, portal, ...data },
    });
    return toDto(row);
  }

  /** Forgets the saved login; the next use needs `pnpm portal-login` again. */
  async clearSession(userId: string, portal: Portal): Promise<PortalAccountDto> {
    await this.find(userId, portal);
    const row = await this.prisma.db.portalAccount.update({
      where: { userId_portal: { userId, portal } },
      data: { sessionStateEnc: null, status: 'needs_login' },
    });
    return toDto(row);
  }

  async remove(userId: string, portal: Portal): Promise<void> {
    await this.find(userId, portal);
    await this.prisma.db.portalAccount.delete({ where: { userId_portal: { userId, portal } } });
  }

  private async find(userId: string, portal: Portal): Promise<Row> {
    const row = await this.prisma.db.portalAccount.findUnique({ where: { userId_portal: { userId, portal } } });
    if (!row) throw new NotFoundException('No account saved for this portal');
    return row;
  }
}

function toDto(row: Row): PortalAccountDto {
  return {
    portal: row.portal as Portal,
    username: row.username,
    hasPassword: row.passwordEnc !== null,
    hasSession: row.sessionStateEnc !== null,
    status: row.status as PortalAccountStatus,
    lastOkAt: row.lastOkAt?.toISOString() ?? null,
  };
}
