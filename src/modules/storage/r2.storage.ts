import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { ObjectStorage } from './object-storage';

/**
 * Cloudflare R2 through its S3-compatible API.
 * Free tier: 10 GB storage and no egress fees, which suits profile photos served via Cloudflare.
 */
@Injectable()
export class R2Storage extends ObjectStorage {
  private readonly logger = new Logger(R2Storage.name);
  private readonly client: S3Client | null;
  private readonly bucket: string;
  private readonly publicBase: string;

  constructor(config: ConfigService<AppConfig, true>) {
    super();
    const s = config.get('storage', { infer: true });
    this.bucket = s.r2Bucket;
    this.publicBase = s.r2PublicBaseUrl;
    const ready = !!(s.r2AccountId && s.r2AccessKeyId && s.r2SecretAccessKey && s.r2Bucket && s.r2PublicBaseUrl);
    this.client = ready
      ? new S3Client({
          region: 'auto',
          endpoint: `https://${s.r2AccountId}.r2.cloudflarestorage.com`,
          credentials: { accessKeyId: s.r2AccessKeyId, secretAccessKey: s.r2SecretAccessKey },
        })
      : null;
    if (!ready) this.logger.warn('R2 is not configured — photo uploads are disabled');
  }

  get configured() {
    return this.client !== null;
  }

  presignPut(key: string, contentType: string, contentLength: number, expiresInSec: number) {
    return getSignedUrl(
      this.client!,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType, ContentLength: contentLength, CacheControl: 'public, max-age=31536000, immutable' }),
      // Sign Content-Type too (not signed by default), so R2 rejects an upload of any other type.
      { expiresIn: expiresInSec, signableHeaders: new Set(['content-type', 'content-length']) },
    );
  }

  async head(key: string) {
    try {
      const res = await this.client!.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: res.ContentLength ?? 0, contentType: res.ContentType };
    } catch (err) {
      if ((err as { name?: string }).name === 'NotFound' || (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw err;
    }
  }

  async delete(key: string) {
    await this.client!.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  publicUrl(key: string) {
    return `${this.publicBase}/${key}`;
  }

  keyFromPublicUrl(url: string) {
    return url.startsWith(`${this.publicBase}/`) ? url.slice(this.publicBase.length + 1) : null;
  }
}
