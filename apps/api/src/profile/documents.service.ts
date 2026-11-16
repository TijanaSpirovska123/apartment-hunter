import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Injectable, NotFoundException, UnsupportedMediaTypeException } from '@nestjs/common';
import { decryptFile, encryptFile, loadEncryptionKey } from '../crypto/file-crypto.js';
import { PrismaService } from '../prisma.service.js';
import { findRepoRoot } from '../repo-root.js';
import { ProfileService } from './profile.service.js';

export const DOCUMENT_KINDS = ['schufa', 'income', 'id', 'self_disclosure', 'cv', 'other'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

/** What the API returns. The storage key and hash stay on the server. */
export interface DocumentDto {
  id: string;
  kind: string;
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export interface UploadedPdf {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profiles: ProfileService,
  ) {}

  async list(userId: string): Promise<DocumentDto[]> {
    const docs = await this.prisma.db.document.findMany({
      where: { profile: { userId } },
      orderBy: { createdAt: 'desc' },
    });
    return docs.map(toDto);
  }

  async upload(userId: string, kind: DocumentKind, file: UploadedPdf): Promise<DocumentDto> {
    // Both the declared type and the file's own first bytes must say PDF.
    if (file.mimetype !== 'application/pdf' || !file.buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new UnsupportedMediaTypeException('Only PDF files can be uploaded');
    }
    const key = loadEncryptionKey();
    const profileId = await this.profiles.profileId(userId);
    const storageKey = `${randomUUID()}.bin`;
    await mkdir(uploadsDir(), { recursive: true });
    await writeFile(resolve(uploadsDir(), storageKey), encryptFile(file.buffer, key), { mode: 0o600 });

    const doc = await this.prisma.db.document.create({
      data: {
        profileId,
        kind,
        filename: safeFilename(file.originalname),
        mime: 'application/pdf',
        sizeBytes: file.buffer.length,
        storageKey,
        sha256: createHash('sha256').update(file.buffer).digest('hex'),
      },
    });
    return toDto(doc);
  }

  /** The original bytes; refuses to hand out anything whose hash no longer matches. */
  async read(userId: string, id: string): Promise<{ filename: string; bytes: Buffer }> {
    const doc = await this.find(userId, id);
    const bytes = decryptFile(await readFile(resolve(uploadsDir(), doc.storageKey)), loadEncryptionKey());
    if (createHash('sha256').update(bytes).digest('hex') !== doc.sha256) {
      throw new Error(`Document ${doc.id} does not match its stored hash`);
    }
    return { filename: doc.filename, bytes };
  }

  async remove(userId: string, id: string): Promise<void> {
    const doc = await this.find(userId, id);
    await this.prisma.db.document.delete({ where: { id: doc.id } });
    await rm(resolve(uploadsDir(), doc.storageKey), { force: true });
  }

  private async find(userId: string, id: string) {
    const doc = await this.prisma.db.document.findFirst({ where: { id, profile: { userId } } });
    if (!doc) throw new NotFoundException('Document not found');
    return doc;
  }
}

function uploadsDir(): string {
  return process.env.UPLOADS_DIR ?? resolve(findRepoRoot() ?? process.cwd(), 'uploads');
}

/** Keeps the name readable but harmless: no folders, no control characters, ends in .pdf. */
export function safeFilename(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? '';
  let cleaned = '';
  for (let i = 0; i < last.length; i++) {
    const code = last.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f && code !== 0x22) cleaned += last[i]; // no control chars, no "
  }
  const base = cleaned
    .trim()
    .slice(0, 200);
  const named = base === '' ? 'document' : base;
  return /\.pdf$/i.test(named) ? named : `${named}.pdf`;
}

function toDto(doc: { id: string; kind: string; filename: string; sizeBytes: number; createdAt: Date }): DocumentDto {
  return {
    id: doc.id,
    kind: doc.kind,
    filename: doc.filename,
    sizeBytes: doc.sizeBytes,
    createdAt: doc.createdAt.toISOString(),
  };
}
