import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { MAX_OWN_MESSAGE_CHARS } from '@apartment-hunter/shared';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import {
  DOCUMENT_KINDS,
  DocumentsService,
  MAX_DOCUMENT_BYTES,
  type DocumentDto,
  type UploadedPdf,
} from './documents.service.js';
import { ProfileService, type ProfileDto } from './profile.service.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === '' ? null : v));

const profileSchema = z.object({
  displayName: optionalText(120),
  householdSize: z.int().min(1).max(20).nullable(),
  occupation: optionalText(200),
  netIncomeEur: z.int().min(0).max(1_000_000).nullable(),
  moveInDate: z.iso.date().nullable(),
  pets: z.boolean(),
  smoker: z.boolean(),
  aboutText: optionalText(5000),
  messageLanguage: z.enum(['de', 'en']),
  // F4.7; optional so older clients that do not send it keep the saved text.
  ownMessage: optionalText(MAX_OWN_MESSAGE_CHARS).optional(),
});

const membersSchema = z.object({
  members: z
    .array(z.object({ fullName: z.string().trim().min(1).max(120), role: z.string().trim().min(1).max(60) }))
    .max(10),
});

@Controller()
export class ProfileController {
  constructor(
    private readonly profiles: ProfileService,
    private readonly documents: DocumentsService,
  ) {}

  @Get('profile')
  get(@CurrentUser() user: AuthUser): Promise<ProfileDto> {
    return this.profiles.get(user.id);
  }

  @Put('profile')
  update(
    @CurrentUser() user: AuthUser,
    @Body({ schema: profileSchema }) body: z.infer<typeof profileSchema>,
  ): Promise<ProfileDto> {
    return this.profiles.update(user.id, body);
  }

  @Put('profile/members')
  replaceMembers(
    @CurrentUser() user: AuthUser,
    @Body({ schema: membersSchema }) body: z.infer<typeof membersSchema>,
  ): Promise<ProfileDto> {
    return this.profiles.replaceMembers(user.id, body.members);
  }

  @Get('documents')
  list(@CurrentUser() user: AuthUser): Promise<DocumentDto[]> {
    return this.documents.list(user.id);
  }

  /** multipart/form-data: `file` (PDF, max 10 MB) and `kind`. Larger files get 413, other types 415. */
  @Post('documents')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1 } }))
  upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadedPdf | undefined,
    @Body('kind', { schema: z.enum(DOCUMENT_KINDS) }) kind: (typeof DOCUMENT_KINDS)[number],
  ): Promise<DocumentDto> {
    if (!file) throw new BadRequestException('file is required');
    return this.documents.upload(user.id, kind, file);
  }

  @Get('documents/:id/download')
  async download(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ): Promise<void> {
    const { filename, bytes } = await this.documents.read(user.id, id);
    const ascii = filename.replace(/[^\x20-\x7e]/g, '_');
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(bytes.length),
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(bytes);
  }

  @Delete('documents/:id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.documents.remove(user.id, id);
  }
}
