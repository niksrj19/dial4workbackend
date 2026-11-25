import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Public, Roles } from '../../common/auth/decorators';
import { OPS_OR_SUPER, Role } from '../../common/auth/role.enum';
import { AppError } from '../../common/errors/app-error';
import { ModeParamDto, RazorpayKeysDto, UpdateSettingDto } from './dto/settings.dto';
import { IntegrationsService } from './integrations.service';
import { SettingsService } from './settings.service';

@ApiTags('Settings')
@Controller()
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly integrations: IntegrationsService,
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

  /** payments_enabled / payments_mode need super_admin; turning payments on needs keys for the active mode. */
  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Put('admin/settings/:key')
  async update(@Param('key') key: string, @Body() dto: UpdateSettingDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    this.settings.assertCanChange(key, user);
    if (key === 'payments_enabled' && dto.value === true) {
      const mode = await this.settings.get('payments_mode');
      if (!(await this.integrations.getRazorpay(mode))) throw new AppError('PAYMENT_KEYS_MISSING', HttpStatus.CONFLICT, { mode });
    }
    return this.settings.set(key, dto.value, user, req.ip);
  }

  @ApiBearerAuth()
  @Roles(Role.SuperAdmin)
  @Get('admin/integrations/razorpay')
  razorpay() {
    return this.integrations.maskedRazorpay();
  }

  @ApiBearerAuth()
  @Roles(Role.SuperAdmin)
  @Put('admin/integrations/razorpay/:mode')
  setRazorpay(@Param() p: ModeParamDto, @Body() dto: RazorpayKeysDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.integrations.setRazorpay(p.mode, dto, user.id, req.ip);
  }

  @ApiBearerAuth()
  @Roles(Role.SuperAdmin)
  @Post('admin/integrations/razorpay/:mode/test')
  @HttpCode(200)
  testRazorpay(@Param() p: ModeParamDto) {
    return this.integrations.testRazorpay(p.mode);
  }
}
