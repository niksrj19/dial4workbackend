import { randomBytes } from 'crypto';
import { SecretsCipher } from './secrets-cipher';

describe('SecretsCipher', () => {
  const cipher = new SecretsCipher(randomBytes(32).toString('base64'));

  it('round-trips a secret', () => {
    const enc = cipher.encrypt('rzp_live_secret_value');
    expect(enc.ciphertext).not.toContain('rzp_live');
    expect(cipher.decrypt(enc)).toBe('rzp_live_secret_value');
  });

  it('uses a fresh IV every time', () => {
    expect(cipher.encrypt('same').iv).not.toBe(cipher.encrypt('same').iv);
  });

  it('refuses tampered ciphertext', () => {
    const enc = cipher.encrypt('value');
    const tampered = { ...enc, ciphertext: Buffer.from('other').toString('base64') };
    expect(() => cipher.decrypt(tampered)).toThrow();
  });

  it('refuses decryption with another master key', () => {
    const enc = cipher.encrypt('value');
    expect(() => new SecretsCipher(randomBytes(32).toString('base64')).decrypt(enc)).toThrow();
  });

  it('rejects a master key of the wrong length', () => {
    expect(() => new SecretsCipher(randomBytes(16).toString('base64'))).toThrow();
  });
});
