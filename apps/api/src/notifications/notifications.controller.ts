import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import { NotificationsService, type NotificationDto, type NotificationListDto } from './notifications.service.js';

const readSchema = z.object({ read: z.boolean() });
const actionSchema = z.object({ action: z.enum(['open', 'apply', 'skip']) });

/** F3.3: the bell in the toolbar. */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  /** The newest notifications and the unread count. */
  @Get()
  list(@CurrentUser() user: AuthUser): Promise<NotificationListDto> {
    return this.notifications.list(user.id);
  }

  /** Polled by the bell every ~30 s. */
  @Get('unread-count')
  async unreadCount(@CurrentUser() user: AuthUser): Promise<{ unread: number }> {
    return { unread: await this.notifications.unreadCount(user.id) };
  }

  @Post('read-all')
  @HttpCode(200)
  async markAllRead(@CurrentUser() user: AuthUser): Promise<{ marked: number }> {
    return { marked: await this.notifications.markAllRead(user.id) };
  }

  /** Mark one as read or unread. */
  @Patch(':id/read')
  setRead(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: readSchema }) body: z.output<typeof readSchema>,
  ): Promise<NotificationDto> {
    return this.notifications.setRead(user.id, id, body.read);
  }

  /** Open / Apply / Skip pressed on a flat. */
  @Post(':id/action')
  @HttpCode(200)
  act(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: actionSchema }) body: z.output<typeof actionSchema>,
  ): Promise<NotificationDto> {
    return this.notifications.act(user.id, id, body.action);
  }

  /** F6.2: removes the entry from the bell. */
  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.notifications.remove(user.id, id);
  }
}
