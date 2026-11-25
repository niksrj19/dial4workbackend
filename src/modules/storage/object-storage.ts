/**
 * What the app needs from file storage. R2 implements it in production; tests use an
 * in-memory fake. Swapping to S3/GCS later means one new class, no other changes.
 */
export abstract class ObjectStorage {
  abstract get configured(): boolean;

  /**
   * A short-lived URL the app can PUT the file to directly (the file never passes through
   * our server). Content type and exact size are part of the signature, so the client
   * cannot upload a different type or a bigger file with it.
   */
  abstract presignPut(key: string, contentType: string, contentLength: number, expiresInSec: number): Promise<string>;

  /** Size and type of an uploaded object, or null if it does not exist. */
  abstract head(key: string): Promise<{ size: number; contentType: string | undefined } | null>;

  abstract delete(key: string): Promise<void>;

  /** Public URL where the object is served from (CDN / custom domain). */
  abstract publicUrl(key: string): string;

  /** The storage key for a public URL we produced, or null if the URL is not ours. */
  abstract keyFromPublicUrl(url: string): string | null;
}
