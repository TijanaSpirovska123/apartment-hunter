import { Injectable, NotFoundException } from '@nestjs/common';
import type { CheckInterval, Portal } from '@apartment-hunter/shared';
import { PrismaService } from '../prisma.service.js';

/** What the owner edits. Every bound is optional; `portalSearchUrls` only has keys for chosen portals. */
export interface SearchInput {
  name: string;
  active: boolean;
  minRooms: number | null;
  maxRooms: number | null;
  minM2: number | null;
  maxM2: number | null;
  minRentEur: number | null;
  maxRentEur: number | null;
  areaPlaces: string[];
  areaZips: string[];
  description: string | null;
  portals: Portal[];
  portalSearchUrls: Partial<Record<Portal, string[]>>;
  checkInterval: CheckInterval;
  autoApply: boolean;
  minScore: number;
}

export interface SearchDto extends SearchInput {
  id: string;
  createdAt: string;
  /** Start of the most recent crawl of this search, if any (crawls arrive in F2.1). */
  lastCrawlAt: string | null;
  /** Listings this search notified or applied to (skipped ones not counted). */
  matchCount: number;
}

/** Match decisions that count as a match for the owner. */
const COUNTED_DECISIONS = ['notify', 'auto_apply'];

type SearchRow = Awaited<ReturnType<PrismaService['db']['search']['findFirstOrThrow']>>;

@Injectable()
export class SearchesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<SearchDto[]> {
    const rows = await this.prisma.db.search.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
    return this.withStats(rows);
  }

  async get(userId: string, id: string): Promise<SearchDto> {
    const [dto] = await this.withStats([await this.find(userId, id)]);
    return dto;
  }

  async create(userId: string, input: SearchInput): Promise<SearchDto> {
    const row = await this.prisma.db.search.create({ data: { userId, ...input } });
    return (await this.withStats([row]))[0];
  }

  async update(userId: string, id: string, input: SearchInput): Promise<SearchDto> {
    await this.find(userId, id);
    await this.prisma.db.search.update({ where: { id }, data: input });
    return this.get(userId, id);
  }

  /** Pause or resume without sending the whole search. */
  async setActive(userId: string, id: string, active: boolean): Promise<SearchDto> {
    await this.find(userId, id);
    await this.prisma.db.search.update({ where: { id }, data: { active } });
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.db.search.deleteMany({ where: { id, userId } });
    if (count === 0) throw new NotFoundException('Search not found');
  }

  /** Another user's search is reported as missing, never as forbidden. */
  private async find(userId: string, id: string): Promise<SearchRow> {
    const row = await this.prisma.db.search.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('Search not found');
    return row;
  }

  private async withStats(rows: SearchRow[]): Promise<SearchDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [crawls, matches] = await Promise.all([
      this.prisma.db.crawlRun.groupBy({
        by: ['searchId'],
        where: { searchId: { in: ids } },
        _max: { startedAt: true },
      }),
      this.prisma.db.listingMatch.groupBy({
        by: ['searchId'],
        where: { searchId: { in: ids }, decision: { in: COUNTED_DECISIONS } },
        _count: { _all: true },
      }),
    ]);
    const lastCrawl = new Map(crawls.map((c) => [c.searchId, c._max.startedAt]));
    const matchCount = new Map(matches.map((m) => [m.searchId, m._count._all]));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      active: r.active,
      minRooms: r.minRooms === null ? null : r.minRooms.toNumber(),
      maxRooms: r.maxRooms === null ? null : r.maxRooms.toNumber(),
      minM2: r.minM2,
      maxM2: r.maxM2,
      minRentEur: r.minRentEur,
      maxRentEur: r.maxRentEur,
      areaPlaces: r.areaPlaces,
      areaZips: r.areaZips,
      description: r.description,
      portals: r.portals as Portal[],
      portalSearchUrls: (r.portalSearchUrls ?? {}) as Partial<Record<Portal, string[]>>,
      checkInterval: r.checkInterval as CheckInterval,
      autoApply: r.autoApply,
      minScore: r.minScore,
      createdAt: r.createdAt.toISOString(),
      lastCrawlAt: lastCrawl.get(r.id)?.toISOString() ?? null,
      matchCount: matchCount.get(r.id) ?? 0,
    }));
  }
}
