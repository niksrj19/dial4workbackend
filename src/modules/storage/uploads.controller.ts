import { Body, Controller, Delete, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/auth/decorators';
import { ConfirmPhotoDto, PresignPhotoDto } from './dto/uploads.dto';
import { UploadsService } from './uploads.service';

@ApiTags('Photos')
@ApiBearerAuth()
@Controller('me/photo')
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  /** Step 1: get a signed URL, then PUT the file to it with the returned headers. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('upload-url')
  presign(@CurrentUser() user: AuthUser, @Body() dto: PresignPhotoDto) {
    return this.uploads.presignProfilePhoto(user.id, dto.contentType, dto.sizeBytes);
  }

  /** Step 3: after the upload succeeded, attach it to the profile. */
  @Put()
  confirm(@CurrentUser() user: AuthUser, @Body() dto: ConfirmPhotoDto) {
    return this.uploads.confirmProfilePhoto(user.id, dto.key);
  }

  @Delete()
  remove(@CurrentUser() user: AuthUser) {
    return this.uploads.removeProfilePhoto(user.id);
  }
}
