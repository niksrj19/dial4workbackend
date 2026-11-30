import { Body, Controller, Get, HttpStatus, Param, Put, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Public, Roles } from '../../common/auth/decorators';
import { OPS_OR_SUPER } from '../../common/auth/role.enum';
import { AppError } from '../../common/errors/app-error';
import type { AppConfig } from '../../config/configuration';
import { UpdateSettingDto } from './dto/settings.dto';
import { SettingsService } from './settings.service';

@ApiTags('Settings')
@Controller()
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly appConfig: ConfigService<AppConfig, true>,
  ) {}
  /** Feature flags and limits the app needs at start-up (e.g. hide Plans when payments are off). */
  @Public()
  @Get('config')
  config() {
    return this.settings.publicConfig();
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Get('admin/settings')
  all() {
    return this.settings.all();
  }

  /** Money settings need super_admin; turning payments on needs the Razorpay keys in .env. */
  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Put('admin/settings/:key')
  async update(@Param('key') key: string, @Body() dto: UpdateSettingDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    this.settings.assertCanChange(key, user);
    if (key === 'payments_enabled' && dto.value === true) {
      const { keyId, keySecret } = this.appConfig.get('razorpay', { infer: true });
      if (!keyId || !keySecret) throw new AppError('PAYMENT_KEYS_MISSING', HttpStatus.CONFLICT);
    }
    return this.settings.set(key, dto.value, user, req.ip);
  }
}
