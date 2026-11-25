import { ConfigService } from '@nestjs/config';
import { R2Storage } from './r2.storage';

const config = (storage: Record<string, unknown>) => ({ get: () => storage }) as unknown as ConfigService<never, true>;
const full = {
  r2AccountId: 'acc123',
  r2AccessKeyId: 'AKIDEXAMPLE',
  r2SecretAccessKey: 'secretexample',
  r2Bucket: 'marketplace-media',
  r2PublicBaseUrl: 'https://media.example.in',
  maxUploadBytes: 5 * 1024 * 1024,
};

describe('R2Storage', () => {
  it('is disabled when any setting is missing', () => {
    expect(new R2Storage(config({ ...full, r2SecretAccessKey: '' })).configured).toBe(false);
  });

  it('signs a PUT URL for the R2 endpoint that pins content type and length (offline signing)', async () => {
    const r2 = new R2Storage(config(full));
    const url = new URL(await r2.presignPut('profile-photos/u/p.jpg', 'image/jpeg', 1234, 300));
    expect(url.host).toBe('marketplace-media.acc123.r2.cloudflarestorage.com');
    expect(url.pathname).toBe('/profile-photos/u/p.jpg');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    const signed = url.searchParams.get('X-Amz-SignedHeaders') ?? '';
    expect(signed).toContain('content-length');
    expect(signed).toContain('content-type');
  });

  it('maps keys to public URLs and back', () => {
    const r2 = new R2Storage(config(full));
    expect(r2.publicUrl('a/b.jpg')).toBe('https://media.example.in/a/b.jpg');
    expect(r2.keyFromPublicUrl('https://media.example.in/a/b.jpg')).toBe('a/b.jpg');
    expect(r2.keyFromPublicUrl('https://evil.example/a/b.jpg')).toBeNull();
  });
});
