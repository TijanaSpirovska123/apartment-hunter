import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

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
