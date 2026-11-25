import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { ObjectStorage } from './object-storage';
import { R2Storage } from './r2.storage';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';

@Module({
  imports: [UsersModule],
  controllers: [UploadsController],
  providers: [UploadsService, { provide: ObjectStorage, useClass: R2Storage }],
  exports: [ObjectStorage],
})
export class StorageModule {}
