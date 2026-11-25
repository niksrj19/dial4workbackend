import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppSetting } from './entities/app-setting.entity';
import { IntegrationSecret } from './entities/integration-secret.entity';
import { IntegrationsService } from './integrations.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

/** Cross-cutting: available to every module without importing it. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AppSetting, IntegrationSecret])],
  controllers: [SettingsController],
  providers: [SettingsService, IntegrationsService],
  exports: [SettingsService, IntegrationsService],
})
export class SettingsModule {}
