import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { canApplyOn, handSendReason, writeApplicationMessage } from '@apartment-hunter/shared';
import { PrismaService } from '../prisma.service.js';
import { ProfileService } from '../profile/profile.service.js';

/** draft | queued | sending | sent | failed | needs_user */
export type ApplicationStatus = string;

export interface ApplicationDto {
  id: string;
  listingId: string;
  listingTitle: string;
  /** The listing on the portal (for "Copy & open"). */
  listingUrl: string;
  portal: string;
  /** F4.4: the app has no sender for this portal; the owner sends by hand and marks it sent. */
  sendByHand: boolean;
  /** manual | one_tap | auto */
  mode: string;
  status: ApplicationStatus;
  message: string;
  documentIds: string[];
  createdAt: string;
  queuedAt: string | null;
  sentAt: string | null;
  error: string | null;
  /** Why Send is not possible right now (portal without a sender yet, not logged in), or null. F4.2. */
  sendBlockedReason: string | null;
}

const findRow = (prisma: PrismaService, userId: string, id: string) =>
  prisma.db.application.findFirst({
    where: { id, userId },
    include: { listing: { select: { title: true, url: true, portal: true, city: true, landlordType: true } } },
  });
type Row = NonNullable<Awaited<ReturnType<typeof findRow>>>;

/**
 * F4.1: application drafts. The message is written from the profile with the German template (no AI
 * needed); the owner edits it and picks the documents. F4.2: Send queues it; the worker sends it
 * (max 10 per hour, one at a time per portal, kill switch).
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
    if (existing) return this.dto(await this.find(userId, existing.id));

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
    return this.dto(await this.find(userId, row.id));
  }

  async get(userId: string, id: string): Promise<ApplicationDto> {
    return this.dto(await this.find(userId, id));
  }

  /** Saves the edited message and the chosen documents; only while it is a draft. */
  async update(userId: string, id: string, message: string, documentIds: string[]): Promise<ApplicationDto> {
    const row = await this.find(userId, id);
    this.assertDraft(row);
    const own = await this.documents(userId);
    if (documentIds.some((d) => !own.some((o) => o.id === d))) throw new UnprocessableEntityException('Unknown document');
    await this.prisma.db.application.update({ where: { id }, data: { message, documentIds: [...new Set(documentIds)] } });
    return this.dto(await this.find(userId, id));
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
    return this.dto(await this.find(userId, id));
  }

  /**
   * F4.2: saves the final message and documents and queues the application; the worker sends it within
   * about a minute (later when the hourly limit is reached or sending is paused).
   */
  async send(userId: string, id: string, message: string, documentIds: string[]): Promise<ApplicationDto> {
    const row = await this.find(userId, id);
    this.assertDraft(row);
    const blocked = await this.sendBlockedReason(userId, row.listing.portal);
    if (blocked) throw new UnprocessableEntityException(blocked);
    await this.update(userId, id, message, documentIds);
    const { count } = await this.prisma.db.application.updateMany({
      where: { id, status: 'draft' },
      data: { status: 'queued', queuedAt: new Date(), error: null },
    });
    if (count === 0) throw new ConflictException('Only a draft can be sent');
    return this.dto(await this.find(userId, id));
  }

  /**
   * F4.4: the owner sent it by hand on the portal (ImmoScout24, or a portal without a sender yet): saves
   * the final text and documents and records it as sent, so the flat counts as applied and the worker
   * never touches it. Not counted towards the 10 sends per hour (the app sent nothing).
   */
  async markSent(userId: string, id: string, message: string, documentIds: string[]): Promise<ApplicationDto> {
    const row = await this.find(userId, id);
    this.assertDraft(row);
    if (canApplyOn(row.listing.portal)) throw new UnprocessableEntityException(`Use Send: the app sends on ${row.listing.portal} itself.`);
    await this.update(userId, id, message, documentIds);
    const { count } = await this.prisma.db.application.updateMany({
      where: { id, status: 'draft' },
      data: { status: 'sent', mode: 'manual', sentAt: new Date(), error: null },
    });
    if (count === 0) throw new ConflictException('Only a draft can be marked as sent');
    return this.dto(await this.find(userId, id));
  }

  /** Takes a queued application back to draft, as long as the worker has not started sending it. */
  async cancel(userId: string, id: string): Promise<ApplicationDto> {
    await this.find(userId, id);
    const { count } = await this.prisma.db.application.updateMany({
      where: { id, userId, status: 'queued' },
      data: { status: 'draft', queuedAt: null },
    });
    if (count === 0) throw new ConflictException('Only a queued application can be cancelled');
    return this.dto(await this.find(userId, id));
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

  private async dto(row: Row): Promise<ApplicationDto> {
    return { ...toDto(row), sendBlockedReason: await this.sendBlockedReason(row.userId, row.listing.portal) };
  }

  private async sendBlockedReason(userId: string, portal: string): Promise<string | null> {
    if (!canApplyOn(portal)) return handSendReason(portal);
    const account = await this.prisma.db.portalAccount.findUnique({
      where: { userId_portal: { userId, portal } },
      select: { sessionStateEnc: true },
    });
    if (!account?.sessionStateEnc) return `Log in on ${portal} first: run "pnpm portal-login ${portal}" (Portals page).`;
    return null;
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

function toDto(row: Row): Omit<ApplicationDto, 'sendBlockedReason'> {
  return {
    id: row.id,
    listingId: row.listingId,
    listingTitle: row.listing.title,
    listingUrl: row.listing.url,
    portal: row.listing.portal,
    sendByHand: !canApplyOn(row.listing.portal),
    mode: row.mode,
    status: row.status,
    message: row.message ?? '',
    documentIds: row.documentIds,
    createdAt: row.createdAt.toISOString(),
    queuedAt: row.queuedAt?.toISOString() ?? null,
    sentAt: row.sentAt?.toISOString() ?? null,
    error: row.error,
  };
}
