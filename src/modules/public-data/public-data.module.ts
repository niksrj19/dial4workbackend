import { Global, Module } from '@nestjs/common';
import { PublicDataService } from './public-data.service';

/** Available everywhere: modules that change public data call PublicDataService.changed(). */
@Global()
@Module({ providers: [PublicDataService], exports: [PublicDataService] })
export class PublicDataModule {}
