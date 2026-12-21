import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Locks a store's credentials (an AI key, a payment key) before they are stored. Each value is tied to the place it
 * belongs to, such as `ai:<storeId>`, so a locked value copied to another store does not open there.
 */
export class SecretBox {
  private readonly key: Buffer;

  /** 32 random bytes as base64. Losing it makes every stored credential unreadable. */
  constructor(base64Key: string) {
    this.key = Buffer.from(base64Key, 'base64');
    if (this.key.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes as base64');
  }

  lock(value: string, place: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv, { authTagLength: 16 }).setAAD(Buffer.from(place));
    const locked = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return ['v1', iv, cipher.getAuthTag(), locked]
      .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
      .join('.');
  }

  open(locked: string, place: string): string {
    const [version, iv, tag, value] = locked.split('.');
    if (version !== 'v1' || !iv || !tag || value === undefined) throw new Error('This is not a locked value');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'), { authTagLength: 16 })
      .setAAD(Buffer.from(place))
      .setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(value, 'base64url')), decipher.final()]).toString('utf8');
  }
}
