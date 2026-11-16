import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { PORTALS, PORTAL_HOSTS, type Portal } from '@apartment-hunter/shared';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import { PortalAccountsService, type PortalAccountDto } from './portal-accounts.service.js';

const portalParam = z.enum(PORTALS);

const credentialsSchema = z.object({
  username: z.string().trim().min(1).max(254),
  /** Omit (or send empty) to keep the stored password. */
  password: z
    .string()
    .max(256)
    .optional()
    .transform((v) => (v ? v : undefined)),
});

/** Playwright storageState. Extra cookie fields (expires, sameSite …) pass through unchanged. */
const storageStateSchema = z.object({
  cookies: z
    .array(z.looseObject({ name: z.string().max(4096), value: z.string().max(16_384), domain: z.string().max(253) }))
    .max(500),
  origins: z
    .array(
      z.object({
        origin: z.url().max(2000),
        localStorage: z.array(z.object({ name: z.string().max(4096), value: z.string().max(1_000_000) })).max(1000),
      }),
    )
    .max(50),
});

@Controller('portal-accounts')
export class PortalAccountsController {
  constructor(private readonly accounts: PortalAccountsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<PortalAccountDto[]> {
    return this.accounts.list(user.id);
  }

  @Put(':portal')
  saveCredentials(
    @CurrentUser() user: AuthUser,
    @Param('portal', { schema: portalParam }) portal: Portal,
    @Body({ schema: credentialsSchema }) body: z.output<typeof credentialsSchema>,
  ): Promise<PortalAccountDto> {
    return this.accounts.saveCredentials(user.id, portal, body.username, body.password);
  }

  /** Called by `pnpm portal-login <portal>` after the owner logged in by hand. */
  @Put(':portal/session')
  saveSession(
    @CurrentUser() user: AuthUser,
    @Param('portal', { schema: portalParam }) portal: Portal,
    @Body({ schema: storageStateSchema }) body: z.output<typeof storageStateSchema>,
  ): Promise<PortalAccountDto> {
    const host = PORTAL_HOSTS[portal];
    const onPortal = (domain: string) => {
      const d = domain.replace(/^\./, '');
      return d === host || d.endsWith(`.${host}`);
    };
    if (!body.cookies.some((c) => onPortal(c.domain))) {
      throw new BadRequestException(`No ${host} cookies: log in on the portal first`);
    }
    // Only the portal's own cookies and storage are kept; trackers on other sites are dropped.
    return this.accounts.saveSession(user.id, portal, {
      cookies: body.cookies.filter((c) => onPortal(c.domain)),
      origins: body.origins.filter((o) => onPortal(new URL(o.origin).hostname)),
    });
  }

  @Delete(':portal/session')
  clearSession(
    @CurrentUser() user: AuthUser,
    @Param('portal', { schema: portalParam }) portal: Portal,
  ): Promise<PortalAccountDto> {
    return this.accounts.clearSession(user.id, portal);
  }

  @Delete(':portal')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('portal', { schema: portalParam }) portal: Portal): Promise<void> {
    return this.accounts.remove(user.id, portal);
  }
}
