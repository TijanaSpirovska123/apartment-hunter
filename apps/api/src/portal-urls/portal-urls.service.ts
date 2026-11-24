import { Injectable } from '@nestjs/common';
import type { Prisma } from '@apartment-hunter/db';
import { CRAWL_PORTALS, DEFAULT_PORTAL_URLS } from '@apartment-hunter/shared';
import { PrismaService } from '../prisma.service.js';

export type CrawlPortal = (typeof CRAWL_PORTALS)[number];

/** F1.6: one portal's search URLs on the Portals page. */
export interface PortalUrlsDto {
  portal: CrawlPortal;
  urls: string[];
  /** The built-in URLs for the Freiburg region ("Add default URLs"). */
  defaults: string[];
}

/** Gives a new user the default URLs of every crawled portal. Used at sign-up, inside its transaction. */
export async function addDefaultPortalUrls(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.portalUrl.createMany({
    data: CRAWL_PORTALS.flatMap((portal) => DEFAULT_PORTAL_URLS[portal].map((url) => ({ userId, portal, url }))),
    skipDuplicates: true,
  });
}

@Injectable()
export class PortalUrlsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<PortalUrlsDto[]> {
    const rows = await this.prisma.db.portalUrl.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      select: { portal: true, url: true },
    });
    return CRAWL_PORTALS.map((portal) => ({
      portal,
      urls: rows.filter((r) => r.portal === portal).map((r) => r.url),
      defaults: [...DEFAULT_PORTAL_URLS[portal]],
    }));
  }

  /** Replaces the portal's list; URLs already there keep their row (and their place in the list). */
  async replace(userId: string, portal: CrawlPortal, urls: string[]): Promise<PortalUrlsDto> {
    await this.prisma.db.$transaction(async (tx) => {
      await tx.portalUrl.deleteMany({ where: { userId, portal, url: { notIn: urls } } });
      await tx.portalUrl.createMany({ data: urls.map((url) => ({ userId, portal, url })), skipDuplicates: true });
    });
    return this.one(userId, portal);
  }

  /** Adds the default URLs that are missing; keeps the owner's own. */
  async addDefaults(userId: string, portal: CrawlPortal): Promise<PortalUrlsDto> {
    await this.prisma.db.portalUrl.createMany({
      data: DEFAULT_PORTAL_URLS[portal].map((url) => ({ userId, portal, url })),
      skipDuplicates: true,
    });
    return this.one(userId, portal);
  }

  private async one(userId: string, portal: CrawlPortal): Promise<PortalUrlsDto> {
    const found = (await this.list(userId)).find((p) => p.portal === portal);
    if (!found) throw new Error(`${portal} is not crawled`);
    return found;
  }
}
