import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Public } from '../../common/auth/decorators';
import { AuthService, RequestContext } from './auth.service';
import { GoogleLoginDto, LinkPhoneVerifyDto, RefreshDto, SendOtpDto, VerifyOtpDto } from './dto/auth.dto';

const ctxOf = (req: Request, deviceId?: string): RequestContext => ({
  ip: req.ip,
  userAgent: req.headers['user-agent'],
  deviceId: deviceId ?? (req.headers['x-device-id'] as string | undefined),
});

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Sends a 6-digit OTP on WhatsApp (console in dev — the code is returned as `devCode`). */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('otp/send')
  @HttpCode(200)
  sendOtp(@Body() dto: SendOtpDto, @Req() req: Request) {
    return this.auth.sendLoginOtp(dto.phone, dto.turnstileToken, ctxOf(req));
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('otp/verify')
  @HttpCode(200)
  verifyOtp(@Body() dto: VerifyOtpDto, @Req() req: Request) {
    return this.auth.verifyLoginOtp(dto.phone, dto.code, ctxOf(req, dto.deviceId));
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('google')
  @HttpCode(200)
  google(@Body() dto: GoogleLoginDto, @Req() req: Request) {
    return this.auth.loginWithGoogle(dto.idToken, ctxOf(req, dto.deviceId));
  }

  /** Rotates the refresh token and returns a fresh access token with the latest roles. */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: RefreshDto, @Req() req: Request) {
    return this.auth.refresh(dto.refreshToken, ctxOf(req));
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: RefreshDto) {
    await this.auth.logout(dto.refreshToken);
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('link/phone/send')
  @HttpCode(200)
  linkPhoneSend(@CurrentUser() user: AuthUser, @Body() dto: SendOtpDto, @Req() req: Request) {
    return this.auth.sendLinkPhoneOtp(user.id, dto.phone, ctxOf(req));
  }

  @ApiBearerAuth()
  @Post('link/phone/verify')
  @HttpCode(200)
  linkPhoneVerify(@CurrentUser() user: AuthUser, @Body() dto: LinkPhoneVerifyDto, @Req() req: Request) {
    return this.auth.verifyLinkPhoneOtp(user.id, dto.phone, dto.code, ctxOf(req));
  }
}
