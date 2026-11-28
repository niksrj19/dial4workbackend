import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, OptionalAuth, Roles } from '../../common/auth/decorators';
import { ANALYTICS_READERS, Role } from '../../common/auth/role.enum';
import { AnalyticsDashboardService } from './analytics-dashboard.service';
import { AnalyticsInsightsService } from './analytics-insights.service';
import { AnalyticsService } from './analytics.service';
import { DashboardQueryDto, DateRangeQueryDto, RollupDto, SearchTermsQueryDto, TopWorkersQueryDto, TrackEventsDto } from './dto/analytics.dto';

@ApiTags('Analytics')
@Controller()
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly insights: AnalyticsInsightsService,
    private readonly dashboards: AnalyticsDashboardService,
  ) {}

  /** App sends batched screen/tap events. Works logged in or out. */
  @OptionalAuth()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('events')
  @HttpCode(202)
  track(@Body() dto: TrackEventsDto, @CurrentUser() user?: AuthUser) {
    return this.analytics.trackClientBatch(dto, user);
  }

  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/overview')
  overview(@Query() q: DateRangeQueryDto) {
    return this.analytics.overview(q);
  }

  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/funnel')
  funnel(@Query() q: DateRangeQueryDto) {
    return this.analytics.funnel(q);
  }

  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/search-terms')
  searchTerms(@Query() q: SearchTermsQueryDto) {
    return this.analytics.searchTerms(q);
  }

  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/area-demand')
  areaDemand(@Query() q: DateRangeQueryDto) {
    return this.analytics.areaDemand(q);
  }

  // ---------------------------------------------------------------- dashboard insights

  /**
   * The whole admin dashboard in one call (summary, trend, skills, top workers, cities, areas,
   * demand gaps, zero-result terms, peak hours, funnel). Cached 5 minutes per filter;
   * fresh=true reloads. Full worker phone numbers for ops and super admins only.
   */
  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/dashboard')
  dashboard(@Query() q: DashboardQueryDto, @CurrentUser() user: AuthUser) {
    const showPhone = user.roles.some((r) => r === Role.OpsAdmin || r === Role.SuperAdmin);
    const { fresh, ...range } = q;
    return this.dashboards.dashboard({ from: range.from, to: range.to, cityId: range.cityId }, { showPhone, fresh });
  }

  /** Headline numbers vs the previous period of the same length, plus worker supply health. */
  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/summary')
  summary(@Query() q: DateRangeQueryDto) {
    return this.insights.summary(q);
  }

  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/trend')
  trend(@Query() q: DateRangeQueryDto) {
    return this.insights.trend(q);
  }

  /** Demand vs supply for every skill, and per category. */
  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/skills')
  skills(@Query() q: DateRangeQueryDto) {
    return this.insights.skills(q);
  }

  /** Workers getting the most calls / views / hires. Full phone numbers for ops and super admins only. */
  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/top-workers')
  topWorkers(@Query() q: TopWorkersQueryDto, @CurrentUser() user: AuthUser) {
    const showPhone = user.roles.some((r) => r === Role.OpsAdmin || r === Role.SuperAdmin);
    return this.insights.topWorkers(q, { showPhone });
  }

  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/cities')
  cities(@Query() q: DateRangeQueryDto) {
    return this.insights.cities(q);
  }

  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/areas')
  areas(@Query() q: DateRangeQueryDto) {
    return this.insights.areas(q);
  }

  @ApiBearerAuth()
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/peak-hours')
  peakHours(@Query() q: DateRangeQueryDto) {
    return this.insights.peakHours(q);
  }

  /** Normally run hourly by the job queue; exposed for super admins to backfill a day. */
  @ApiBearerAuth()
  @Roles(Role.SuperAdmin)
  @Post('admin/analytics/rollup')
  @HttpCode(200)
  async rollup(@Body() dto: RollupDto) {
    const result = await this.analytics.rollupDay(dto.date);
    this.dashboards.clear();
    return result;
  }
}
