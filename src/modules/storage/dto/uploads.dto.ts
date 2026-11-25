import { IsIn, IsInt, IsString, Matches, Max, Min } from 'class-validator';

export const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
export type ImageType = keyof typeof IMAGE_TYPES;

export class PresignPhotoDto {
  @IsIn(Object.keys(IMAGE_TYPES))
  contentType: ImageType;

  /** Exact file size in bytes (the app compresses the photo first, ~1080px JPEG). */
  @IsInt()
  @Min(1)
  @Max(50 * 1024 * 1024)
  sizeBytes: number;
}

export class ConfirmPhotoDto {
  /** The `key` returned by the presign call. */
  @IsString()
  @Matches(/^profile-photos\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/)
  key: string;
}
