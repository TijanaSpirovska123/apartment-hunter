import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service.js';

/** match | portal_blocked | portal_ok (later needs_user). */
export type NotificationKind = string;
export type NotificationAction = 'open' | 'apply' | 'skip';

/** The flat behind a `match` notification. */
export interface NotificationListingDto {
  listingId: string;
  portal: string;
  url: string;
  imageUrl: string | null;
  warmRentEur: number | null;
  coldRentEur: number | null;
  m2: number | null;
  rooms: number | null;
  zip: string | null;
  city: string | null;
}

export interface NotificationDto {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  createdAt: string;
  readAt: string | null;
  action: NotificationAction | null;
  /** For `match`: the search it matched, its score (null when AI scoring is off) and the flat. */
  searchName: string | null;
  score: number | null;
  listing: NotificationListingDto | null;
}

export interface NotificationListDto {
  items: NotificationDto[];
  unread: number;
}

/** The bell shows the newest ones; older ones go with the nightly cleanup of their flat. */
export const NOTIFICATION_LIST_LIMIT = 100;

const num = (v: { toString(): string } | null) => (v == null ? null : Number(v.toString()));

const include = {
  match: {
    select: {
      score: true,
      search: { select: { name: true } },
      listing: {
        select: {
          id: true,
          portal: true,
          url: true,
          imageUrls: true,
          warmRentEur: true,
          coldRentEur: true,
          m2: true,
          rooms: true,
          zip: true,
          city: true,
        },
      },
    },
  },
} as const;

/** Newest first, with the flat for match notifications. */
const newest = (prisma: PrismaService, userId: string) =>
  prisma.db.notification.findMany({
    where: { userId, hiddenAt: null },
    include,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: NOTIFICATION_LIST_LIMIT,
  });
type Row = Awaited<ReturnType<typeof newest>>[number];

/** F3.3: the bell. Every query is scoped to the signed-in user. */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<NotificationListDto> {
    const [rows, unread] = await Promise.all([
      newest(this.prisma, userId),
      this.unreadCount(userId),
    ]);
    return { items: rows.map(toDto), unread };
  }

  unreadCount(userId: string): Promise<number> {
    return this.prisma.db.notification.count({ where: { userId, readAt: null, hiddenAt: null } });
  }

  async setRead(userId: string, id: string, read: boolean): Promise<NotificationDto> {
    await this.find(userId, id);
    const row = await this.prisma.db.notification.update({
      where: { id },
      data: { readAt: read ? new Date() : null },
      include,
    });
    return toDto(row);
  }

  async markAllRead(userId: string): Promise<number> {
    const { count } = await this.prisma.db.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return count;
  }

  /** Open / Apply / Skip on a flat: stored (to learn from later) and the notification counts as read. */
  async act(userId: string, id: string, action: NotificationAction): Promise<NotificationDto> {
    const existing = await this.find(userId, id);
    if (existing.matchId === null) throw new NotFoundException('This notification is not about a flat');
    const now = new Date();
    const row = await this.prisma.db.notification.update({
      where: { id },
      data: { action, actedAt: now, readAt: existing.readAt ?? now },
      include,
    });
    return toDto(row);
  }

  /**
   * F6.2 Delete: the entry leaves the bell (it is kept hidden, so the same flat is not notified again).
   */
  async remove(userId: string, id: string): Promise<void> {
    const existing = await this.find(userId, id);
    const now = new Date();
    await this.prisma.db.notification.update({ where: { id }, data: { hiddenAt: now, readAt: existing.readAt ?? now } });
  }

  private async find(userId: string, id: string) {
    const row = await this.prisma.db.notification.findFirst({ where: { id, userId, hiddenAt: null } });
    if (!row) throw new NotFoundException('Notification not found');
    return row;
  }
}

function toDto(row: Row): NotificationDto {
  const match = row.match;
  const l = match?.listing;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
    action: (row.action as NotificationAction | null) ?? null,
    searchName: match?.search.name ?? null,
    score: match?.score ?? null,
    listing: l
      ? {
          listingId: l.id,
          portal: l.portal,
          url: l.url,
          imageUrl: l.imageUrls[0] ?? null,
          warmRentEur: num(l.warmRentEur),
          coldRentEur: num(l.coldRentEur),
          m2: num(l.m2),
          rooms: num(l.rooms),
          zip: l.zip,
          city: l.city,
        }
      : null,
  };
}
