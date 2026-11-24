import { Injectable } from '@nestjs/common';
import { CRAWL_PORTALS } from '@apartment-hunter/shared';
import { PrismaService } from '../prisma.service.js';

export type CrawlPortal = (typeof CRAWL_PORTALS)[number];

/**
 * F1.6: one portal's extra search URLs on the Portals page, read for every search of the user that ticks the
 * portal. Optional since F1.7: each search's own URLs are built from its place and radius.
 */
export interface PortalUrlsDto {
  portal: CrawlPortal;
  urls: string[];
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

  private async one(userId: string, portal: CrawlPortal): Promise<PortalUrlsDto> {
    const found = (await this.list(userId)).find((p) => p.portal === portal);
    if (!found) throw new Error(`${portal} is not crawled`);
    return found;
  }
}
