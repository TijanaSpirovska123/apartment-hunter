import { randomBytes } from 'node:crypto';
import { decryptFile, encryptFile, loadEncryptionKey } from './file-crypto.js';

describe('file encryption (AES-256-GCM)', () => {
  const key = randomBytes(32);
  const pdf = Buffer.from('%PDF-1.7\nhello schufa\n%%EOF');

  it('round-trips and hides the PDF', () => {
    const stored = encryptFile(pdf, key);
    expect(stored.includes(Buffer.from('%PDF'))).toBe(false);
    expect(stored.includes(Buffer.from('schufa'))).toBe(false);
    expect(decryptFile(stored, key)).toEqual(pdf);
  });

  it('uses a fresh IV every time', () => {
    expect(encryptFile(pdf, key)).not.toEqual(encryptFile(pdf, key));
  });

  it('rejects tampered bytes and a wrong key', () => {
    const stored = encryptFile(pdf, key);
    const tampered = Buffer.from(stored);
    tampered[tampered.length - 1] ^= 1;
    expect(() => decryptFile(tampered, key)).toThrow();
    expect(() => decryptFile(stored, randomBytes(32))).toThrow();
    expect(() => decryptFile(pdf, key)).toThrow(/Not an encrypted document/);
  });

  it('insists on a 32-byte key', () => {
    expect(() => loadEncryptionKey('')).toThrow(/APP_ENCRYPTION_KEY/);
    expect(() => loadEncryptionKey(randomBytes(16).toString('base64'))).toThrow(/APP_ENCRYPTION_KEY/);
    expect(loadEncryptionKey(key.toString('base64'))).toEqual(key);
  });
});
