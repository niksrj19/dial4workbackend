import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

export interface EncryptedValue {
  ciphertext: string;
  iv: string;
  authTag: string;
}

/**
 * AES-256-GCM with a master key that lives only in the environment (SECRETS_MASTER_KEY),
 * never in the database. A database dump alone cannot reveal the stored keys.
 */
export class SecretsCipher {
  private readonly key: Buffer;

  constructor(masterKeyBase64: string) {
    this.key = Buffer.from(masterKeyBase64, 'base64');
    if (this.key.length !== 32) throw new Error('SECRETS_MASTER_KEY must be 32 bytes (base64)');
  }

  encrypt(plain: string): EncryptedValue {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return { ciphertext: ciphertext.toString('base64'), iv: iv.toString('hex'), authTag: cipher.getAuthTag().toString('hex') };
  }

  decrypt(v: EncryptedValue): string {
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(v.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(v.authTag, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(v.ciphertext, 'base64')), decipher.final()]).toString('utf8');
  }
}
