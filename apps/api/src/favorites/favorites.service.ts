import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service.js';

/** One kept flat on the Favorites page (F6.2). */
export interface FavoriteDto {
  listingId: string;
  title: string;
  portal: string;
  url: string;
  imageUrl: string | null;
  warmRentEur: number | null;
  coldRentEur: number | null;
  m2: number | null;
  rooms: number | null;
  zip: string | null;
  city: string | null;
  /** When the user starred it. */
  favoritedAt: string;
  /** The user's searches that found it. */
  searchNames: string[];
  /** The user's application for it (draft, queued, sent, …), or null. */
  applicationStatus: string | null;
  /** True when the portal no longer lists it. */
  gone: boolean;
}

const num = (v: { toString(): string } | null) => (v == null ? null : Number(v.toString()));

const listingSelect = (userId: string) =>
  ({
    id: true,
    title: true,
    portal: true,
    url: true,
    imageUrls: true,
    warmRentEur: true,
    coldRentEur: true,
    m2: true,
    rooms: true,
    zip: true,
    city: true,
    goneAt: true,
    matches: { where: { search: { userId } }, select: { search: { select: { name: true } } } },
    applications: { where: { userId }, select: { status: true } },
  }) as const;

/** F6.2: flats a user keeps. Every query is scoped to the signed-in user. */
@Injectable()
export class FavoritesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<FavoriteDto[]> {
    const rows = await this.prisma.db.favorite.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { listing: { select: listingSelect(userId) } },
    });
    return rows.map((r) => toDto(r.listing, r.createdAt));
  }

  /**
   * Stars a flat one of the user's searches found, and takes it out of the bell (each flat in one place).
   * Pressing it twice keeps the first time.
   */
  async add(userId: string, listingId: string): Promise<FavoriteDto> {
    const db = this.prisma.db;
    const found = await db.listingMatch.findFirst({ where: { listingId, search: { userId } }, select: { id: true } });
    if (!found) throw new NotFoundException('Flat not found');
    const now = new Date();
    const favorite = await db.$transaction(async (tx) => {
      const row = await tx.favorite.upsert({
        where: { userId_listingId: { userId, listingId } },
        create: { userId, listingId },
        update: {},
      });
      await tx.notification.updateMany({
        where: { userId, hiddenAt: null, match: { listingId } },
        data: { hiddenAt: now },
      });
      await tx.notification.updateMany({ where: { userId, readAt: null, match: { listingId } }, data: { readAt: now } });
      return row;
    });
    const listing = await db.listing.findUniqueOrThrow({ where: { id: listingId }, select: listingSelect(userId) });
    return toDto(listing, favorite.createdAt);
  }

  async remove(userId: string, listingId: string): Promise<void> {
    const { count } = await this.prisma.db.favorite.deleteMany({ where: { userId, listingId } });
    if (count === 0) throw new NotFoundException('Not in your favorites');
  }
}

type ListingRow = {
  id: string;
  title: string;
  portal: string;
  url: string;
  imageUrls: string[];
  warmRentEur: { toString(): string } | null;
  coldRentEur: { toString(): string } | null;
  m2: { toString(): string } | null;
  rooms: { toString(): string } | null;
  zip: string | null;
  city: string | null;
  goneAt: Date | null;
  matches: { search: { name: string } }[];
  applications: { status: string }[];
};

function toDto(l: ListingRow, favoritedAt: Date): FavoriteDto {
  return {
    listingId: l.id,
    title: l.title,
    portal: l.portal,
    url: l.url,
    imageUrl: l.imageUrls[0] ?? null,
    warmRentEur: num(l.warmRentEur),
    coldRentEur: num(l.coldRentEur),
    m2: num(l.m2),
    rooms: num(l.rooms),
    zip: l.zip,
    city: l.city,
    favoritedAt: favoritedAt.toISOString(),
    searchNames: [...new Set(l.matches.map((m) => m.search.name))].sort(),
    applicationStatus: l.applications[0]?.status ?? null,
    gone: l.goneAt !== null,
  };
}
