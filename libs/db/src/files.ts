import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Server-side file helpers shared by api and worker (moved from the api for F4.2: the worker sends the
// encrypted PDFs and the portal session, and stores encrypted screenshots).

// AES-256-GCM for files at rest. Layout: "AHE1" | 12-byte IV | 16-byte auth tag | ciphertext.
// A fresh IV per file; the tag makes any change to the stored bytes fail decryption.
const MAGIC = Buffer.from('AHE1');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + IV_BYTES + TAG_BYTES;

/** Reads APP_ENCRYPTION_KEY (32 bytes, base64). Throws a clear error instead of running without one. */
export function loadEncryptionKey(value = process.env.APP_ENCRYPTION_KEY): Buffer {
  const key = Buffer.from(value ?? '', 'base64');
  if (key.length !== 32) {
    throw new Error('APP_ENCRYPTION_KEY must be 32 random bytes in base64 (see .env.example)');
  }
  return key;
}

export function encryptFile(plain: Buffer, key: Buffer): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

export function decryptFile(stored: Buffer, key: Buffer): Buffer {
  if (stored.length < HEADER_BYTES || !stored.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Not an encrypted document');
  }
  const iv = stored.subarray(MAGIC.length, MAGIC.length + IV_BYTES);
  const tag = stored.subarray(MAGIC.length + IV_BYTES, HEADER_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(stored.subarray(HEADER_BYTES)), decipher.final()]);
}

/** The monorepo root (the folder with pnpm-workspace.yaml), found from the calling file's folder. */
export function findRepoRoot(from = process.cwd()): string | null {
  for (let dir = resolve(from); dir !== resolve(dir, '..'); dir = resolve(dir, '..')) {
    if (existsSync(resolve(dir, 'pnpm-workspace.yaml'))) return dir;
  }
  return null;
}

/** Where encrypted uploads and screenshots live: UPLOADS_DIR, else <repo>/uploads (gitignored). */
export function uploadsDir(): string {
  return process.env.UPLOADS_DIR ?? resolve(findRepoRoot(import.meta.dirname) ?? process.cwd(), 'uploads');
}
