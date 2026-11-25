import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { MAX_MESSAGE_CHARS } from '@apartment-hunter/shared';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import { ApplicationsService, type ApplicationDto, type ApplicationListItem } from './applications.service.js';

const draftSchema = z.object({ listingId: z.uuid() });
const regenerateSchema = z.object({ documentIds: z.array(z.uuid()).max(20).optional() });
const updateSchema = z.object({
  message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
  documentIds: z.array(z.uuid()).max(20),
});

/** F4.1: application drafts (message + documents), edited before sending. */
@Controller('applications')
export class ApplicationsController {
  constructor(private readonly applications: ApplicationsService) {}

  /** The flat's application; a new draft with the template message when there is none yet. */
  @Post('draft')
  @HttpCode(200)
  draft(@CurrentUser() user: AuthUser, @Body({ schema: draftSchema }) body: z.output<typeof draftSchema>): Promise<ApplicationDto> {
    return this.applications.draft(user.id, body.listingId);
  }

  /** F4.6: all applications, newest first. */
  @Get()
  list(@CurrentUser() user: AuthUser): Promise<ApplicationListItem[]> {
    return this.applications.list(user.id);
  }

  /** F4.6: the send's screenshot (decrypted PNG), never cached. */
  @Get(':id/screenshot')
  async screenshot(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response): Promise<void> {
    const png = await this.applications.screenshot(user.id, id);
    res.set({
      'Content-Type': 'image/png',
      'Content-Length': String(png.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(png);
  }

  /** F4.6: queues a failed application again. */
  @Post(':id/retry')
  @HttpCode(200)
  retry(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ApplicationDto> {
    return this.applications.retry(user.id, id);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ApplicationDto> {
    return this.applications.get(user.id, id);
  }

  @Put(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: updateSchema }) body: z.output<typeof updateSchema>,
  ): Promise<ApplicationDto> {
    return this.applications.update(user.id, id, body.message, body.documentIds);
  }

  /** Writes the template again from the current profile (discards edits); optionally with new documents. */
  @Post(':id/regenerate')
  @HttpCode(200)
  regenerate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: regenerateSchema }) body: z.output<typeof regenerateSchema>,
  ): Promise<ApplicationDto> {
    return this.applications.regenerate(user.id, id, body.documentIds);
  }

  /** F4.2: saves the final message and documents and queues it; the worker sends it. */
  @Post(':id/send')
  @HttpCode(200)
  send(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: updateSchema }) body: z.output<typeof updateSchema>,
  ): Promise<ApplicationDto> {
    return this.applications.send(user.id, id, body.message, body.documentIds);
  }

  /** F4.4: sent by hand on the portal (no sender there); records the final text as sent. */
  @Post(':id/mark-sent')
  @HttpCode(200)
  markSent(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: updateSchema }) body: z.output<typeof updateSchema>,
  ): Promise<ApplicationDto> {
    return this.applications.markSent(user.id, id, body.message, body.documentIds);
  }

  /** Back to draft while it is still waiting in the queue. */
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ApplicationDto> {
    return this.applications.cancel(user.id, id);
  }

  @Delete(':id')
  @HttpCode(204)
  discard(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.applications.discard(user.id, id);
  }
}
