import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'crypto';
import { Role } from '../../common/auth/role.enum';
import { DomainEvents, WorkerChanged } from '../../common/events/domain-events';
import { AppError } from '../../common/errors/app-error';
import { AppConfig } from '../../config/configuration';
import { UsersService } from '../users/users.service';
import { IMAGE_TYPES, ImageType } from './dto/uploads.dto';
import { ObjectStorage } from './object-storage';

const PRESIGN_TTL_SECONDS = 300;

/**
 * Profile photo flow (2 calls + 1 direct upload):
 *  1. POST /me/photo/upload-url → signed PUT URL + key (5 min, fixed type and size)
 *  2. app PUTs the file straight to R2
 *  3. PUT /me/photo { key } → we check the object really exists, has the right size/type,
 *     and sits under THIS user's folder, then save its public URL.
 */
@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);
  private readonly maxBytes: number;

  constructor(
    private readonly storage: ObjectStorage,
    private readonly users: UsersService,
    private readonly events: EventEmitter2,
    config: ConfigService<AppConfig, true>,
  ) {
    this.maxBytes = config.get('storage.maxUploadBytes', { infer: true });
  }

  private assertConfigured() {
    if (!this.storage.configured) throw new AppError('STORAGE_NOT_CONFIGURED', HttpStatus.SERVICE_UNAVAILABLE);
  }

  async presignProfilePhoto(userId: string, contentType: ImageType, sizeBytes: number) {
    this.assertConfigured();
    if (!(contentType in IMAGE_TYPES)) throw new AppError('UPLOAD_TYPE_NOT_ALLOWED', HttpStatus.BAD_REQUEST);
    if (sizeBytes > this.maxBytes) throw new AppError('UPLOAD_TOO_LARGE', HttpStatus.BAD_REQUEST, { maxBytes: this.maxBytes });

    const key = `profile-photos/${userId}/${randomUUID()}.${IMAGE_TYPES[contentType]}`;
    const uploadUrl = await this.storage.presignPut(key, contentType, sizeBytes, PRESIGN_TTL_SECONDS);
    return {
      key,
      uploadUrl,
      method: 'PUT' as const,
      headers: { 'Content-Type': contentType, 'Content-Length': String(sizeBytes) },
      expiresInSec: PRESIGN_TTL_SECONDS,
      maxBytes: this.maxBytes,
    };
  }

  async confirmProfilePhoto(userId: string, key: string) {
    this.assertConfigured();
    // A user can only attach files from their own folder.
    if (!key.startsWith(`profile-photos/${userId}/`)) throw AppError.forbidden({ reason: 'not_your_upload' });

    const meta = await this.storage.head(key);
    if (!meta) throw new AppError('UPLOAD_NOT_FOUND', HttpStatus.BAD_REQUEST);
    if (meta.size > this.maxBytes) {
      await this.storage.delete(key);
      throw new AppError('UPLOAD_TOO_LARGE', HttpStatus.BAD_REQUEST);
    }
    if (!meta.contentType || !(meta.contentType in IMAGE_TYPES)) {
      await this.storage.delete(key);
      throw new AppError('UPLOAD_TYPE_NOT_ALLOWED', HttpStatus.BAD_REQUEST);
    }

    const user = await this.users.getById(userId);
    const previousKey = user.photoUrl ? this.storage.keyFromPublicUrl(user.photoUrl) : null;
    const updated = await this.users.setPhotoUrl(userId, this.storage.publicUrl(key));
    if (previousKey && previousKey !== key) await this.safeDelete(previousKey);
    await this.afterPhotoChange(updated.id, updated.roles);
    return this.users.toMe(updated);
  }

  async removeProfilePhoto(userId: string) {
    const user = await this.users.getById(userId);
    const key = user.photoUrl ? this.storage.keyFromPublicUrl(user.photoUrl) : null;
    const updated = await this.users.setPhotoUrl(userId, null);
    if (key && this.storage.configured) await this.safeDelete(key);
    await this.afterPhotoChange(updated.id, updated.roles);
    return this.users.toMe(updated);
  }

  /** Workers' photos appear in search results, so the search row must be rebuilt. */
  private async afterPhotoChange(userId: string, roles: Role[]) {
    if (roles.includes(Role.Worker)) {
      await this.events.emitAsync(DomainEvents.WorkerChanged, { workerId: userId, reason: 'profile' } satisfies WorkerChanged);
    }
  }

  private async safeDelete(key: string) {
    try {
      await this.storage.delete(key);
    } catch (err) {
      this.logger.warn(`Could not delete old photo ${key}: ${String(err)}`);
    }
  }
}
