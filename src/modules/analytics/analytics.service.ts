import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AuthUser } from '../../common/auth/auth-user';
import { JobsService } from '../jobs/jobs.service';
import { TrackInput } from './analytics.events';
import { TrackEventsDto } from './dto/analytics.dto';
import { AnalyticsEvent } from './entities/event.entity';

/** Business day boundaries are in India time. */
const TZ = 'Asia/Kolkata';

export const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() + 5.5 * 3600_000 - n * 86_400_000).toISOString().slice(0, 10);

/**
 * Writes raw events and turns them into small daily rollup tables.
 * Dashboards read rollups only, so they stay fast as events grow.
 */
export const ROLLUP_JOB = 'analytics-rollup';
/** Dashboards never show data older than this for today. */
export const FRESH_MS = 2 * 60_000;

@Injectable()
export class AnalyticsService implements OnModuleInit {
  private readonly logger = new Logger(AnalyticsService.name);
  /** When today's rollup last finished on this instance (ms). */
  private lastTodayRollup = 0;
  private todayRollup?: Promise<unknown>;

  constructor(
    @InjectRepository(AnalyticsEvent) private readonly events: Repository<AnalyticsEvent>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly jobs: JobsService,
  ) {}

  /** Hourly (minute 5): refresh today's rollups; just after midnight also finalise yesterday. */
  onModuleInit() {
    this.jobs.register(ROLLUP_JOB, async () => {
      await this.rollupDay(istToday());
      if (new Date().getUTCHours() === 18) await this.rollupDay(daysAgo(1)); // 00:xx IST
    });
    this.jobs.scheduleCron(ROLLUP_JOB, '5 * * * *');
  }

  /** Never throws: analytics must not break the action being tracked. */
  async track(input: TrackInput): Promise<void> {
    try {
      await this.events.insert({
        eventName: input.eventName,
        userId: input.userId ?? null,
        anonId: input.anonId ?? null,
        sessionId: input.sessionId ?? null,
        role: input.role ?? null,
        lang: input.lang ?? null,
        stateId: input.stateId ?? null,
        cityId: input.cityId ?? null,
        areaId: input.areaId ?? null,
        skillId: input.skillId ?? null,
        workerId: input.workerId ?? null,
        props: (input.props ?? {}) as never,
        ...(input.occurredAt ? { occurredAt: input.occurredAt } : {}),
      });
    } catch (err) {
      this.logger.warn(`track(${input.eventName}) failed: ${String(err)}`);
    }
  }

  /** Client batch from POST /events. The user id comes from the token, never from the body. */
  async trackClientBatch(dto: TrackEventsDto, user?: AuthUser): Promise<{ accepted: number }> {
    const maxSkewMs = 24 * 3600_000;
    const now = Date.now();
    for (const e of dto.events) {
      const ts = e.occurredAt ? new Date(e.occurredAt) : undefined;
      const occurredAt = ts && Math.abs(now - ts.getTime()) < maxSkewMs ? ts : undefined;
      await this.track({
        eventName: e.name,
        userId: user?.id ?? null,
        role: user?.roles?.[0] ?? null,
        anonId: dto.anonId ?? null,
        sessionId: dto.sessionId ?? null,
        lang: dto.lang ?? null,
        cityId: e.cityId ?? null,
        areaId: e.areaId ?? null,
        skillId: e.skillId ?? null,
        workerId: e.workerId ?? null,
        props: e.props ?? {},
        occurredAt,
      });
    }
    return { accepted: dto.events.length };
  }

  /**
   * Dashboards call this first: if today's rollup is older than maxAgeMs, recompute it now
   * (cheap — only today's events). Parallel callers share one run. Returns when the data is from.
   */
  async ensureFresh(maxAgeMs = FRESH_MS): Promise<string> {
    if (Date.now() - this.lastTodayRollup > maxAgeMs) {
      this.todayRollup ??= this.rollupDay(istToday())
        .catch((e) => this.logger.warn(`on-demand rollup failed: ${String(e)}`))
        .finally(() => (this.todayRollup = undefined));
      await this.todayRollup;
    }
    return new Date(this.lastTodayRollup || Date.now()).toISOString();
  }

  /** Recomputes all rollups for one IST day. Idempotent: safe to run every hour. */
  async rollupDay(date: string = istToday()): Promise<{ date: string }> {
    const startedAt = Date.now();
    const range = `occurred_at >= ($1::date)::timestamp AT TIME ZONE '${TZ}'
                   AND occurred_at < ($1::date + 1)::timestamp AT TIME ZONE '${TZ}'`;

    await this.db.transaction(async (em) => {
      await em.query(
        `INSERT INTO daily_metrics (date, city_id, skill_id, searches, zero_results, profile_views, reveals, call_taps, hires, reviews, signups)
         SELECT $1::date, COALESCE(city_id, 0), COALESCE(skill_id, 0),
           count(*) FILTER (WHERE event_name = 'search_performed'),
           count(*) FILTER (WHERE event_name = 'search_zero_results'),
           count(*) FILTER (WHERE event_name = 'worker_profile_viewed'),
           count(*) FILTER (WHERE event_name = 'number_revealed'),
           count(*) FILTER (WHERE event_name = 'call_tapped'),
           count(*) FILTER (WHERE event_name = 'lead_outcome' AND props->>'outcome' = 'hired'),
           count(*) FILTER (WHERE event_name = 'review_submitted'),
           count(*) FILTER (WHERE event_name = 'signup')
         FROM events WHERE ${range}
         GROUP BY 2, 3
         ON CONFLICT (date, city_id, skill_id) DO UPDATE SET
           searches = EXCLUDED.searches, zero_results = EXCLUDED.zero_results,
           profile_views = EXCLUDED.profile_views, reveals = EXCLUDED.reveals,
           call_taps = EXCLUDED.call_taps, hires = EXCLUDED.hires,
           reviews = EXCLUDED.reviews, signups = EXCLUDED.signups`,
        [date],
      );

      await em.query(
        `WITH impressions AS (
           SELECT (jsonb_array_elements_text(props->'workerIds'))::uuid AS worker_id
           FROM events WHERE event_name = 'search_performed' AND ${range}
         ), direct AS (
           SELECT worker_id,
             count(*) FILTER (WHERE event_name = 'worker_profile_viewed') AS profile_views,
             count(*) FILTER (WHERE event_name = 'number_revealed') AS reveals,
             count(*) FILTER (WHERE event_name = 'call_tapped') AS call_taps,
             count(*) FILTER (WHERE event_name = 'lead_outcome' AND props->>'outcome' = 'hired') AS hires
           FROM events WHERE worker_id IS NOT NULL AND ${range} GROUP BY worker_id
         ), imp AS (SELECT worker_id, count(*) AS impressions FROM impressions GROUP BY worker_id)
         INSERT INTO worker_daily_stats (date, worker_id, impressions, profile_views, reveals, call_taps, hires)
         SELECT $1::date, COALESCE(d.worker_id, i.worker_id),
           COALESCE(i.impressions, 0), COALESCE(d.profile_views, 0), COALESCE(d.reveals, 0),
           COALESCE(d.call_taps, 0), COALESCE(d.hires, 0)
         FROM direct d FULL OUTER JOIN imp i ON i.worker_id = d.worker_id
         ON CONFLICT (date, worker_id) DO UPDATE SET
           impressions = EXCLUDED.impressions, profile_views = EXCLUDED.profile_views,
           reveals = EXCLUDED.reveals, call_taps = EXCLUDED.call_taps, hires = EXCLUDED.hires`,
        [date],
      );

      await em.query(
        `INSERT INTO area_demand (date, area_id, skill_id, searches, workers_listed)
         SELECT $1::date, e.area_id, e.skill_id, count(*),
           (SELECT count(*) FROM worker_search ws WHERE ws.area_id = e.area_id AND ws.skill_id = e.skill_id)
         FROM events e
         WHERE e.event_name = 'search_performed' AND e.area_id IS NOT NULL AND e.skill_id IS NOT NULL AND ${range.replace(/occurred_at/g, 'e.occurred_at')}
         GROUP BY e.area_id, e.skill_id
         ON CONFLICT (date, area_id, skill_id) DO UPDATE SET
           searches = EXCLUDED.searches, workers_listed = EXCLUDED.workers_listed`,
        [date],
      );

      await em.query(
        `INSERT INTO hourly_activity (date, hour, city_id, searches, reveals)
         SELECT $1::date, extract(hour FROM occurred_at AT TIME ZONE '${TZ}')::int, COALESCE(city_id, 0),
           count(*) FILTER (WHERE event_name = 'search_performed'),
           count(*) FILTER (WHERE event_name = 'number_revealed')
         FROM events
         WHERE event_name IN ('search_performed', 'number_revealed') AND ${range}
         GROUP BY 2, 3
         ON CONFLICT (date, hour, city_id) DO UPDATE SET searches = EXCLUDED.searches, reveals = EXCLUDED.reveals`,
        [date],
      );

      await em.query(
        `INSERT INTO search_terms_daily (date, city_id, term, count, zero_result_count)
         SELECT $1::date, COALESCE(city_id, 0), lower(left(props->>'term', 80)),
           count(*) FILTER (WHERE event_name = 'search_performed'),
           count(*) FILTER (WHERE event_name = 'search_zero_results')
         FROM events
         WHERE event_name IN ('search_performed', 'search_zero_results') AND props->>'term' IS NOT NULL AND ${range}
         GROUP BY 2, 3
         ON CONFLICT (date, city_id, term) DO UPDATE SET
           count = EXCLUDED.count, zero_result_count = EXCLUDED.zero_result_count`,
        [date],
      );
    });
    if (date === istToday()) this.lastTodayRollup = startedAt;
    return { date };
  }

  // ---------------------------------------------------------------- admin reads (rollups only)

  private range(q: { from?: string; to?: string }) {
    return { from: q.from ?? daysAgo(30), to: q.to ?? istToday() };
  }

  async overview(q: { from?: string; to?: string; cityId?: number; skillId?: number }) {
    await this.ensureFresh();
    const { from, to } = this.range(q);
    const [totals] = await this.db.query(
      `SELECT COALESCE(sum(searches),0)::int AS searches, COALESCE(sum(zero_results),0)::int AS "zeroResults",
              COALESCE(sum(profile_views),0)::int AS "profileViews", COALESCE(sum(reveals),0)::int AS reveals,
              COALESCE(sum(call_taps),0)::int AS "callTaps", COALESCE(sum(hires),0)::int AS hires,
              COALESCE(sum(reviews),0)::int AS reviews, COALESCE(sum(signups),0)::int AS signups
       FROM daily_metrics
       WHERE date BETWEEN $1 AND $2 AND ($3::int IS NULL OR city_id = $3) AND ($4::int IS NULL OR skill_id = $4)`,
      [from, to, q.cityId ?? null, q.skillId ?? null],
    );
    const daily = await this.db.query(
      `SELECT to_char(date, 'YYYY-MM-DD') AS date, sum(searches)::int AS searches, sum(reveals)::int AS reveals,
              sum(hires)::int AS hires, sum(signups)::int AS signups
       FROM daily_metrics
       WHERE date BETWEEN $1 AND $2 AND ($3::int IS NULL OR city_id = $3) AND ($4::int IS NULL OR skill_id = $4)
       GROUP BY date ORDER BY date`,
      [from, to, q.cityId ?? null, q.skillId ?? null],
    );
    return { from, to, totals, daily };
  }

  /** Search → profile view → reveal → call tap → hired → review, with drop-off %. */
  async funnel(q: { from?: string; to?: string; cityId?: number; skillId?: number }) {
    const { totals, from, to } = await this.overview(q);
    const steps = [
      ['search', totals.searches],
      ['profile_view', totals.profileViews],
      ['reveal', totals.reveals],
      ['call_tap', totals.callTaps],
      ['hired', totals.hires],
      ['review', totals.reviews],
    ] as const;
    return {
      from,
      to,
      steps: steps.map(([name, count], i) => ({
        name,
        count,
        conversionFromPrevious: i === 0 || steps[i - 1][1] === 0 ? null : Math.round((count / steps[i - 1][1]) * 1000) / 10,
      })),
    };
  }

  async searchTerms(q: { from?: string; to?: string; cityId?: number; zeroOnly?: boolean }) {
    await this.ensureFresh();
    const { from, to } = this.range(q);
    const items = await this.db.query(
      `SELECT term, sum(count)::int AS count, sum(zero_result_count)::int AS "zeroResults"
       FROM search_terms_daily
       WHERE date BETWEEN $1 AND $2 AND ($3::int IS NULL OR city_id = $3)
       GROUP BY term
       HAVING ($4::boolean IS NOT TRUE OR sum(zero_result_count) > 0)
       ORDER BY count DESC, "zeroResults" DESC LIMIT 100`,
      [from, to, q.cityId ?? null, q.zeroOnly ?? null],
    );
    return { from, to, items };
  }

  /**
   * Where people search a lot but few workers are listed — tells you where to recruit.
   * gapScore = searches per listed worker (searches when nobody is listed).
   */
  async areaDemand(q: { from?: string; to?: string; cityId?: number; skillId?: number }) {
    await this.ensureFresh();
    const { from, to } = this.range(q);
    const items = await this.db.query(
      `SELECT ad.area_id AS "areaId", a.name_en AS "areaEn", a.name_hi AS "areaHi",
              ci.name_en AS "cityEn", ci.name_hi AS "cityHi",
              ad.skill_id AS "skillId", s.name_en AS "skillEn", s.name_hi AS "skillHi",
              sum(ad.searches)::int AS searches,
              (SELECT count(*) FROM worker_search ws WHERE ws.area_id = ad.area_id AND ws.skill_id = ad.skill_id)::int AS "workersListed",
              (SELECT count(*) FROM contact_leads l WHERE l.area_id = ad.area_id AND l.skill_id = ad.skill_id
                 AND l.revealed_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
                 AND l.revealed_at < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')::int AS reveals,
              ST_Y(a.location::geometry) AS lat, ST_X(a.location::geometry) AS lng
       FROM area_demand ad
       JOIN areas a ON a.id = ad.area_id
       JOIN cities ci ON ci.id = a.city_id
       JOIN skills s ON s.id = ad.skill_id
       WHERE ad.date BETWEEN $1 AND $2 AND ($3::int IS NULL OR a.city_id = $3) AND ($4::int IS NULL OR ad.skill_id = $4)
       GROUP BY ad.area_id, a.name_en, a.name_hi, ci.name_en, ci.name_hi, ad.skill_id, s.name_en, s.name_hi, a.location`,
      [from, to, q.cityId ?? null, q.skillId ?? null],
    );
    const ranked = items
      .map((x: { searches: number; workersListed: number }) => ({ ...x, gapScore: Math.round((x.searches / Math.max(x.workersListed, 1)) * 100) / 100 }))
      .sort((a: { gapScore: number; searches: number }, b: { gapScore: number; searches: number }) => b.gapScore - a.gapScore || b.searches - a.searches)
      .slice(0, 200);
    return { from, to, items: ranked };
  }

  /** Live numbers for the worker home screen: last 7 days, straight from events. */
  async workerWeek(workerId: string) {
    const [row] = await this.db.query(
      `SELECT count(*) FILTER (WHERE event_name = 'worker_profile_viewed')::int AS "profileViews",
              count(*) FILTER (WHERE event_name = 'number_revealed')::int AS reveals,
              count(*) FILTER (WHERE event_name = 'worker_confirmed' AND props->>'didJob' = 'true')::int AS jobs
       FROM events WHERE worker_id = $1 AND occurred_at > now() - interval '7 days'`,
      [workerId],
    );
    return row;
  }
}
