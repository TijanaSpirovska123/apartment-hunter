import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { writeApplicationMessage } from '@apartment-hunter/shared';
import { PrismaService } from '../prisma.service.js';
import { ProfileService } from '../profile/profile.service.js';

/** draft | queued | sending | sent | failed | needs_user */
export type ApplicationStatus = string;

export interface ApplicationDto {
  id: string;
  listingId: string;
  listingTitle: string;
  portal: string;
  /** manual | one_tap | auto */
  mode: string;
  status: ApplicationStatus;
  message: string;
  documentIds: string[];
  createdAt: string;
  sentAt: string | null;
  error: string | null;
}

const findRow = (prisma: PrismaService, userId: string, id: string) =>
  prisma.db.application.findFirst({
    where: { id, userId },
    include: { listing: { select: { title: true, portal: true, city: true, landlordType: true } } },
  });
type Row = NonNullable<Awaited<ReturnType<typeof findRow>>>;

/**
 * F4.1: application drafts. The message is written from the profile with the German template (no AI
 * needed); the owner edits it and picks the documents before sending (sending comes with F4.2/F4.3).
 * One application per user and flat (`unique(user_id, listing_id)`). Scoped to the signed-in user.
 */
@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profiles: ProfileService,
  ) {}

  /** Returns the flat's application, creating a draft (template message, all documents) if there is none. */
  async draft(userId: string, listingId: string): Promise<ApplicationDto> {
    const existing = await this.prisma.db.application.findUnique({ where: { userId_listingId: { userId, listingId } } });
    if (existing) return toDto(await this.find(userId, existing.id));

    const listing = await this.visibleListing(userId, listingId);
    const documents = await this.documents(userId);
    const message = await this.template(userId, listing, documents.map((d) => d.kind));
    const row = await this.prisma.db.application.upsert({
      // A parallel request may have created it meanwhile: keep that one.
      where: { userId_listingId: { userId, listingId } },
      update: {},
      create: {
        userId,
        listingId,
        mode: 'one_tap',
        status: 'draft',
        message,
        documentIds: documents.filter((d) => d.kind !== 'other').map((d) => d.id),
      },
    });
    return toDto(await this.find(userId, row.id));
  }

  async get(userId: string, id: string): Promise<ApplicationDto> {
    return toDto(await this.find(userId, id));
  }

  /** Saves the edited message and the chosen documents; only while it is a draft. */
  async update(userId: string, id: string, message: string, documentIds: string[]): Promise<ApplicationDto> {
    const row = await this.find(userId, id);
    this.assertDraft(row);
    const own = await this.documents(userId);
    if (documentIds.some((d) => !own.some((o) => o.id === d))) throw new UnprocessableEntityException('Unknown document');
    await this.prisma.db.application.update({ where: { id }, data: { message, documentIds: [...new Set(documentIds)] } });
    return toDto(await this.find(userId, id));
  }

  /** The template again, from the current profile and the chosen documents (discards edits). */
  async regenerate(userId: string, id: string, documentIds?: string[]): Promise<ApplicationDto> {
    const row = await this.find(userId, id);
    this.assertDraft(row);
    const own = await this.documents(userId);
    const chosen = [...new Set(documentIds ?? row.documentIds)];
    if (chosen.some((d) => !own.some((o) => o.id === d))) throw new UnprocessableEntityException('Unknown document');
    const kinds = own.filter((d) => chosen.includes(d.id)).map((d) => d.kind);
    const message = await this.template(userId, row.listing, kinds);
    await this.prisma.db.application.update({ where: { id }, data: { message, documentIds: chosen } });
    return toDto(await this.find(userId, id));
  }

  /** Throws a draft away; sent applications stay (they are the record of what was sent). */
  async discard(userId: string, id: string): Promise<void> {
    const row = await this.find(userId, id);
    this.assertDraft(row);
    await this.prisma.db.application.delete({ where: { id } });
  }

  private async find(userId: string, id: string): Promise<Row> {
    const row = await findRow(this.prisma, userId, id);
    if (!row) throw new NotFoundException('Application not found');
    return row;
  }

  private assertDraft(row: Row): void {
    if (row.status !== 'draft') throw new ConflictException('Only a draft can be changed');
  }

  /** Only flats one of the user's searches checked: no applying to arbitrary listing ids. */
  private async visibleListing(userId: string, listingId: string) {
    const listing = await this.prisma.db.listing.findFirst({
      where: { id: listingId, matches: { some: { search: { userId } } } },
      select: { title: true, city: true, landlordType: true },
    });
    if (!listing) throw new NotFoundException('Listing not found');
    return listing;
  }

  private documents(userId: string) {
    return this.prisma.db.document.findMany({
      where: { profile: { userId } },
      select: { id: true, kind: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async template(
    userId: string,
    listing: { title: string; city: string | null; landlordType: string | null },
    documentKinds: string[],
  ): Promise<string> {
    const profile = await this.profiles.get(userId);
    return writeApplicationMessage(profile, listing, documentKinds);
  }
}

function toDto(row: Row): ApplicationDto {
  return {
    id: row.id,
    listingId: row.listingId,
    listingTitle: row.listing.title,
    portal: row.listing.portal,
    mode: row.mode,
    status: row.status,
    message: row.message ?? '',
    documentIds: row.documentIds,
    createdAt: row.createdAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    error: row.error,
  };
}
