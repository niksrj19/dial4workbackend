import { Injectable } from '@nestjs/common';
import { CacheService } from '../../common/cache/cache.service';
import { AnalyticsInsightsService } from './analytics-insights.service';
import { AnalyticsService } from './analytics.service';

export interface DashboardQuery {
  from?: string;
  to?: string;
  cityId?: number;
}

/** Results are kept this long per filter; "Refresh stats" (fresh=true) reloads straight away. */
export const DASHBOARD_TTL_MS = 5 * 60_000;
export const DASHBOARD_CACHE_PREFIX = 'analytics:dashboard:';

/**
 * Everything the admin analytics page shows, in one request: the queries run side by side
 * here instead of the browser server making ten round trips to the API.
 */
@Injectable()
export class AnalyticsDashboardService {
  constructor(
    private readonly insights: AnalyticsInsightsService,
    private readonly analytics: AnalyticsService,
    private readonly cache: CacheService,
  ) {}

  dashboard(q: DashboardQuery, opts: { showPhone: boolean; fresh?: boolean }) {
    const key = `${DASHBOARD_CACHE_PREFIX}${q.from ?? ''}:${q.to ?? ''}:${q.cityId ?? ''}:${opts.showPhone ? 'phone' : 'nophone'}`;
    return this.cache.wrap(key, DASHBOARD_TTL_MS, () => this.load(q, opts.showPhone), { fresh: opts.fresh });
  }

  /** Called after a stats rollup so the next view shows the new numbers. */
  clear() {
    this.cache.clear(DASHBOARD_CACHE_PREFIX);
  }

  private async load(q: DashboardQuery, showPhone: boolean) {
    const allCities = { from: q.from, to: q.to }; // the city list ignores the city filter
    const [summary, trend, skills, workers, cities, areas, demand, terms, hours, funnel] = await Promise.all([
      this.insights.summary(q),
      this.insights.trend(q),
      this.insights.skills(q),
      this.insights.topWorkers({ ...q, limit: 10 }, { showPhone }),
      this.insights.cities(allCities),
      this.insights.areas(q),
      this.analytics.areaDemand(q),
      this.analytics.searchTerms({ ...q, zeroOnly: true }),
      this.insights.peakHours(q),
      this.analytics.funnel(q),
    ]);
    return {
      summary,
      trend: trend.items,
      skills: skills.items,
      categories: skills.categories,
      workers: workers.items,
      cities: cities.items,
      areas: areas.items,
      demand: demand.items,
      terms: terms.items,
      hours: hours.items,
      funnel: funnel.steps,
      cachedAt: new Date().toISOString(),
    };
  }
}
