import { Injectable, NotFoundException } from '@nestjs/common';
import type { CheckInterval, Portal } from '@apartment-hunter/shared';
import { searchSources, type SearchSource } from '@apartment-hunter/shared/geo';
import { PrismaService } from '../prisma.service.js';

/** F1.7: a search's place. */
export interface SearchPlace {
  zip: string;
  name: string;
  lat: number;
  lng: number;
}

/** What the owner edits. Every bound is optional. The portal URLs are built from `place` and `radiusKm` (F1.7). */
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
  place: SearchPlace | null;
  radiusKm: number | null;
  checkInterval: CheckInterval;
  autoApply: boolean;
  minScore: number;
}

/** F1.7: what a search reads, for the form's preview. */
export interface SourcesPreview {
  sources: SearchSource[];
  /** Portals whose URL is found on the first check (Kleinanzeigen looks the town up on its own site). */
  pending: Portal[];
}

export interface SearchDto extends SearchInput {
  id: string;
  createdAt: string;
  /** Start of the most recent crawl of one of the URLs this search reads, if any. */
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
    const row = await this.prisma.db.search.create({ data: { userId, ...columns(input) } });
    return (await this.withStats([row]))[0];
  }

  async update(userId: string, id: string, input: SearchInput): Promise<SearchDto> {
    await this.find(userId, id);
    await this.prisma.db.search.update({ where: { id }, data: columns(input) });
    return this.get(userId, id);
  }

  /** F1.7: the URLs a search with these portals, place and radius would read (extra URLs included). */
  async previewSources(userId: string, portals: Portal[], place: SearchPlace, radiusKm: number): Promise<SourcesPreview> {
    const input = { portals, city: place.name, centerLat: place.lat, centerLng: place.lng, radiusKm };
    const [extras, ids] = await Promise.all([this.extraUrls(userId), this.kleinanzeigenIds()]);
    const { sources, lookups } = searchSources(input, extras, ids);
    return { sources, pending: lookups.length > 0 ? ['kleinanzeigen'] : [] };
  }

  private extraUrls(userId: string) {
    return this.prisma.db.portalUrl.findMany({ where: { userId }, select: { portal: true, url: true }, orderBy: { createdAt: 'asc' } });
  }

  private async kleinanzeigenIds(): Promise<Map<string, number | null>> {
    const rows = await this.prisma.db.portalLocation.findMany({ where: { portal: 'kleinanzeigen' } });
    return new Map(rows.map((r) => [r.query, r.locationId]));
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
    const [extras, kleinanzeigenIds] = await Promise.all([this.extraUrls(rows[0].userId), this.kleinanzeigenIds()]);
    const urlsOf = new Map(rows.map((r) => [r.id, searchSources(r, extras, kleinanzeigenIds).sources.map((s) => s.url)]));
    const allUrls = [...new Set([...urlsOf.values()].flat())];
    const [crawls, oldCrawls, matches] = await Promise.all([
      // Since F1.6 a crawl belongs to its URL; runs made by a search before that still count for it.
      this.prisma.db.crawlRun.groupBy({
        by: ['searchUrl'],
        where: { searchUrl: { in: allUrls } },
        _max: { startedAt: true },
      }),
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
    const byUrl = new Map(crawls.map((c) => [c.searchUrl, c._max.startedAt]));
    const bySearch = new Map(oldCrawls.map((c) => [c.searchId, c._max.startedAt]));
    const lastCrawl = (id: string): Date | null => {
      const times = [...(urlsOf.get(id) ?? []).map((u) => byUrl.get(u)), bySearch.get(id)].filter((t): t is Date => !!t);
      return times.length ? new Date(Math.max(...times.map((t) => t.getTime()))) : null;
    };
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
      place:
        r.city && r.placeZip && r.centerLat !== null && r.centerLng !== null
          ? { zip: r.placeZip, name: r.city, lat: r.centerLat, lng: r.centerLng }
          : null,
      radiusKm: r.radiusKm,
      checkInterval: r.checkInterval as CheckInterval,
      autoApply: r.autoApply,
      minScore: r.minScore,
      createdAt: r.createdAt.toISOString(),
      lastCrawlAt: lastCrawl(r.id)?.toISOString() ?? null,
      matchCount: matchCount.get(r.id) ?? 0,
    }));
  }
}

/** The DTO's `place` lives in four columns. */
function columns(input: SearchInput) {
  const { place, ...rest } = input;
  return {
    ...rest,
    city: place?.name ?? null,
    placeZip: place?.zip ?? null,
    centerLat: place?.lat ?? null,
    centerLng: place?.lng ?? null,
    radiusKm: place ? input.radiusKm : null,
  };
}
