import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AnalyticsDashboardService } from './analytics-dashboard.service';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsInsightsService } from './analytics-insights.service';
import { AnalyticsService } from './analytics.service';
import { AnalyticsEvent } from './entities/event.entity';

/** Cross-cutting: available to every module without importing it. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AnalyticsEvent])],
  controllers: [AnalyticsController],
  providers: [AnalyticsService, AnalyticsInsightsService, AnalyticsDashboardService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
