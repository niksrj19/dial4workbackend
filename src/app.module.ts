import { CacheModule } from './common/cache/cache.module';
import { PublicDataModule } from './modules/public-data/public-data.module';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtAuthGuard } from './common/auth/jwt-auth.guard';
import { RolesGuard } from './common/auth/roles.guard';
import configuration, { AppConfig } from './config/configuration';
import { envValidationSchema } from './config/env.validation';
import { buildTypeOrmOptions } from './database/typeorm.options';
import { HealthController } from './health/health.controller';
import { AccountDeletionModule } from './modules/account-deletion/account-deletion.module';
import { AdminModule } from './modules/admin/admin.module';
import { AgreementsModule } from './modules/agreements/agreements.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { LeadsModule } from './modules/leads/leads.module';
import { LocationsModule } from './modules/locations/locations.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { ReferralsModule } from './modules/referrals/referrals.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { SearchModule } from './modules/search/search.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StorageModule } from './modules/storage/storage.module';
import { UsersModule } from './modules/users/users.module';
import { WorkersModule } from './modules/workers/workers.module';

@Module({
  imports: [
    // ---- infrastructure
    ConfigModule.forRoot({ isGlobal: true, load: [configuration], validationSchema: envValidationSchema }),
    TypeOrmModule.forRootAsync({ useFactory: () => buildTypeOrmOptions() }),
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig, true>) => ({
        secret: config.get('auth.accessSecret', { infer: true }),
        signOptions: { expiresIn: config.get('auth.accessTtl', { infer: true }) as never },
      }),
    }),
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }],
      // e2e tests log in many users from one IP; OTP abuse limits in OtpService still apply.
      skipIf: () => process.env.NODE_ENV === 'test' && process.env.THROTTLE_IN_TESTS !== 'true',
    }),
    EventEmitterModule.forRoot(),

    // ---- cross-cutting
    CacheModule,
    AuditModule,
    SettingsModule,
    NotificationsModule,
    AnalyticsModule,
    JobsModule,
    PublicDataModule,

    // ---- identity
    UsersModule,
    AuthModule,
    StorageModule,
    AccountDeletionModule,

    // ---- marketplace domain
    LocationsModule,
    CatalogModule,
    AgreementsModule,
    WorkersModule,
    SearchModule,
    LeadsModule,
    ReviewsModule,
    PaymentsModule,
    ReferralsModule,

    // ---- staff tools
    AdminModule,
  ],
  controllers: [HealthController],
  providers: [
    // Order matters: rate limit → authenticate → authorise.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
