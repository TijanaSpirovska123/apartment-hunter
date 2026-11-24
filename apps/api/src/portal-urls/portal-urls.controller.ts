import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { CRAWL_PORTALS, isPortalSearchUrl, MAX_PORTAL_URLS } from '@apartment-hunter/shared';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import { PortalUrlsService, type CrawlPortal, type PortalUrlsDto } from './portal-urls.service.js';

const portalParam = z.enum(CRAWL_PORTALS);

const urlsSchema = z.object({
  urls: z
    .array(
      // URLs never contain whitespace; a pasted URL wrapped over two lines does.
      z
        .string()
        .max(2000)
        .transform((u) => u.replace(/\s+/g, '')),
    )
    .max(MAX_PORTAL_URLS * 2)
    .transform((urls) => [...new Set(urls.filter((u) => u.length > 0))]),
});

/** F1.6: the portal search URLs the crawler reads, once per user (Portals page). Searches only tick portals. */
@Controller('portal-urls')
export class PortalUrlsController {
  constructor(private readonly portalUrls: PortalUrlsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<PortalUrlsDto[]> {
    return this.portalUrls.list(user.id);
  }

  @Put(':portal')
  replace(
    @CurrentUser() user: AuthUser,
    @Param('portal', { schema: portalParam }) portal: CrawlPortal,
    @Body({ schema: urlsSchema }) body: z.output<typeof urlsSchema>,
  ): Promise<PortalUrlsDto> {
    if (body.urls.length > MAX_PORTAL_URLS) {
      throw new BadRequestException(`At most ${MAX_PORTAL_URLS} URLs per portal`);
    }
    const wrong = body.urls.filter((url) => !isPortalSearchUrl(portal, url));
    if (wrong.length > 0) throw new BadRequestException(`Not a ${portal} search URL: ${wrong.join(', ')}`);
    return this.portalUrls.replace(user.id, portal, body.urls);
  }

  @Post(':portal/defaults')
  @HttpCode(200)
  addDefaults(
    @CurrentUser() user: AuthUser,
    @Param('portal', { schema: portalParam }) portal: CrawlPortal,
  ): Promise<PortalUrlsDto> {
    return this.portalUrls.addDefaults(user.id, portal);
  }
}
