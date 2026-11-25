import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfig } from '../../config/configuration';
import { AnalyticsModule } from '../analytics/analytics.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { ConsoleOtpChannel, OTP_CHANNEL, WhatsAppOtpChannel } from './channels/otp-channel';
import { AuthIdentity } from './entities/auth-identity.entity';
import { OtpRequest } from './entities/otp-request.entity';
import { RefreshToken } from './entities/refresh-token.entity';
import { GoogleVerifier } from './services/google-verifier.service';
import { OtpService } from './services/otp.service';
import { TokenService } from './services/token.service';
import { TurnstileService } from './services/turnstile.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([AuthIdentity, OtpRequest, RefreshToken]),
    UsersModule,
    NotificationsModule,
    AnalyticsModule,
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    OtpService,
    TokenService,
    GoogleVerifier,
    TurnstileService,
    ConsoleOtpChannel,
    WhatsAppOtpChannel,
    {
      provide: OTP_CHANNEL,
      inject: [ConfigService, ConsoleOtpChannel, WhatsAppOtpChannel],
      useFactory: (config: ConfigService<AppConfig, true>, consoleCh: ConsoleOtpChannel, waCh: WhatsAppOtpChannel) =>
        config.get('otp.channel', { infer: true }) === 'whatsapp' ? waCh : consoleCh,
    },
  ],
  exports: [TokenService],
})
export class AuthModule {}
