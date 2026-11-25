import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AnalyticsService, istToday } from './analytics.service';

export interface RangeQuery {
  from?: string;
  to?: string;
  cityId?: number;
  skillId?: number;
}

export type WorkerSort = 'reveals' | 'profileViews' | 'hires' | 'impressions';

const DAY_MS = 86_400_000;
const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (date: string, n: number) => isoDate(new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS));
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
const n = (v: unknown) => Number(v ?? 0);

/** Shows only the last 4 digits; analysts don't need full phone numbers. */
export const maskPhone = (phone: string | null) => (phone ? `${'•'.repeat(Math.max(phone.length - 4, 0))}${phone.slice(-4)}` : null);

/**
 * Business questions for the admin dashboard:
 *  what people search for, where demand is higher than supply, which workers get the calls,
 *  which cities/areas are active and when. Reads the daily rollup tables (plus a few small
 *  live tables), so it stays fast as raw events grow. Every read first makes sure today's
 *  rollup is at most a few minutes old.
 */
@Injectable()
export class AnalyticsInsightsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly analytics: AnalyticsService,
  ) {}

  /** Resolves the date range (default: last 30 days incl. today) and the period just before it. */
  range(q: RangeQuery) {
    const to = q.to ?? istToday();
    const from = q.from ?? addDays(to, -29);
    const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1);
    return { from, to, days, prevFrom: addDays(from, -days), prevTo: addDays(from, -1) };
  }

  private async fresh() {
    return this.analytics.ensureFresh();
  }

  /** Headline numbers with the previous period for comparison, plus supply health. */
  async summary(q: RangeQuery) {
    const updatedAt = await this.fresh();
    const r = this.range(q);
    const city = q.cityId ?? null;
    const totals = async (from: string, to: string) => {
      const [t] = await this.db.query(
        `SELECT COALESCE(sum(searches),0)::int AS searches, COALESCE(sum(zero_results),0)::int AS "zeroResults",
                COALESCE(sum(profile_views),0)::int AS "profileViews", COALESCE(sum(reveals),0)::int AS reveals,
                COALESCE(sum(call_taps),0)::int AS "callTaps", COALESCE(sum(hires),0)::int AS hires,
                COALESCE(sum(reviews),0)::int AS reviews, COALESCE(sum(signups),0)::int AS signups
         FROM daily_metrics WHERE date BETWEEN $1 AND $2 AND ($3::int IS NULL OR city_id = $3)`,
        [from, to, city],
      );
      const [w] = await this.db.query(
        `SELECT count(*)::int AS "newWorkers" FROM worker_profiles
         WHERE listed_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
           AND listed_at < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
           AND ($3::int IS NULL OR city_id = $3)`,
        [from, to, city],
      );
      const [c] = await this.db.query(
        `SELECT count(DISTINCT l.customer_id)::int AS "activeCustomers"
         FROM contact_leads l JOIN worker_profiles wp ON wp.user_id = l.worker_id
         WHERE l.revealed_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
           AND l.revealed_at < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
           AND ($3::int IS NULL OR wp.city_id = $3)`,
        [from, to, city],
      );
      return { ...t, ...w, ...c, zeroResultRate: pct(t.zeroResults, t.searches), hireRate: pct(t.hires, t.reveals) };
    };
    const [current, previous] = await Promise.all([totals(r.from, r.to), totals(r.prevFrom, r.prevTo)]);

    const [supply] = await this.db.query(
      `SELECT count(*)::int AS listed,
              count(*) FILTER (WHERE wp.is_available)::int AS available,
              count(*) FILTER (WHERE NOT EXISTS (
                SELECT 1 FROM contact_leads l WHERE l.worker_id = wp.user_id
                  AND l.revealed_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
              ))::int AS "noCallsInPeriod"
       FROM worker_profiles wp WHERE wp.is_listed AND ($2::int IS NULL OR wp.city_id = $2)`,
      [r.from, city],
    );

    return { ...r, updatedAt, current, previous, supply };
  }

  /** Daily searches / calls / hires / signups, one row per day with zeros filled in. */
  async trend(q: RangeQuery) {
    await this.fresh();
    const r = this.range(q);
    const rows: { date: string; searches: number; reveals: number; hires: number; signups: number }[] = await this.db.query(
      `SELECT to_char(date, 'YYYY-MM-DD') AS date, sum(searches)::int AS searches, sum(reveals)::int AS reveals,
              sum(hires)::int AS hires, sum(signups)::int AS signups
       FROM daily_metrics WHERE date BETWEEN $1 AND $2 AND ($3::int IS NULL OR city_id = $3)
       GROUP BY date`,
      [r.from, r.to, q.cityId ?? null],
    );
    const byDate = new Map(rows.map((x) => [x.date, x]));
    const days = Array.from({ length: r.days }, (_, i) => addDays(r.from, i));
    return { ...r, items: days.map((date) => byDate.get(date) ?? { date, searches: 0, reveals: 0, hires: 0, signups: 0 }) };
  }

  /**
   * Every active skill with demand (searches, calls, hires) next to supply (listed workers).
   * demandPerWorker > ~5 means customers are waiting for workers there.
   * Also returns the same numbers rolled up per category.
   */
  async skills(q: RangeQuery) {
    await this.fresh();
    const r = this.range(q);
    const rows = await this.db.query(
      `SELECT s.id AS "skillId", s.name_en AS "nameEn", s.name_hi AS "nameHi",
              c.id AS "categoryId", c.name_en AS "categoryEn", c.name_hi AS "categoryHi",
              COALESCE(m.searches,0)::int AS searches, COALESCE(m.zero,0)::int AS "zeroResults",
              COALESCE(m.views,0)::int AS "profileViews", COALESCE(m.reveals,0)::int AS reveals,
              COALESCE(m.hires,0)::int AS hires, COALESCE(sup.workers,0)::int AS workers,
              COALESCE(sup.available,0)::int AS "availableWorkers"
       FROM skills s
       JOIN categories c ON c.id = s.category_id
       LEFT JOIN (
         SELECT skill_id, sum(searches) AS searches, sum(zero_results) AS zero, sum(profile_views) AS views,
                sum(reveals) AS reveals, sum(hires) AS hires
         FROM daily_metrics WHERE date BETWEEN $1 AND $2 AND ($3::int IS NULL OR city_id = $3) AND skill_id <> 0
         GROUP BY skill_id
       ) m ON m.skill_id = s.id
       LEFT JOIN (
         SELECT skill_id, count(DISTINCT worker_id) AS workers, count(DISTINCT worker_id) FILTER (WHERE is_available) AS available
         FROM worker_search WHERE ($3::int IS NULL OR city_id = $3) GROUP BY skill_id
       ) sup ON sup.skill_id = s.id
       WHERE s.is_active
       ORDER BY searches DESC, reveals DESC, s.id`,
      [r.from, r.to, q.cityId ?? null],
    );
    const items = rows.map((x: Record<string, number>) => ({
      ...x,
      zeroResultRate: pct(x.zeroResults, x.searches),
      revealRate: pct(x.reveals, x.searches),
      hireRate: pct(x.hires, x.reveals),
      demandPerWorker: Math.round((x.searches / Math.max(x.workers, 1)) * 10) / 10,
    }));

    const cats = new Map<number, { categoryId: number; nameEn: string; nameHi: string; searches: number; reveals: number; hires: number; workers: number; zeroResults: number }>();
    for (const x of rows) {
      const c = cats.get(x.categoryId) ?? { categoryId: x.categoryId, nameEn: x.categoryEn, nameHi: x.categoryHi, searches: 0, reveals: 0, hires: 0, workers: 0, zeroResults: 0 };
      c.searches += x.searches;
      c.reveals += x.reveals;
      c.hires += x.hires;
      c.workers += x.workers;
      c.zeroResults += x.zeroResults;
      cats.set(x.categoryId, c);
    }
    const totalSearches = rows.reduce((s: number, x: { searches: number }) => s + x.searches, 0);
    const categories = [...cats.values()]
      .map((c) => ({ ...c, share: pct(c.searches, totalSearches) }))
      .sort((a, b) => b.searches - a.searches || b.reveals - a.reveals);

    return { ...r, items, categories };
  }

  /** Workers who get the most attention — calls (number reveals), profile views, hires. */
  async topWorkers(q: RangeQuery & { sort?: WorkerSort; limit?: number }, opts: { showPhone: boolean }) {
    await this.fresh();
    const r = this.range(q);
    const sortCol = { reveals: 'reveals', profileViews: '"profileViews"', hires: 'hires', impressions: 'impressions' }[q.sort ?? 'reveals'];
    const rows = await this.db.query(
      `SELECT u.id AS "workerId", u.name, u.phone, a.name_en AS "areaEn", a.name_hi AS "areaHi",
              ci.name_en AS "cityEn", ci.name_hi AS "cityHi", wp.is_available AS "isAvailable",
              sum(st.impressions)::int AS impressions, sum(st.profile_views)::int AS "profileViews",
              sum(st.reveals)::int AS reveals, sum(st.hires)::int AS hires,
              (SELECT string_agg(s.name_en, ', ' ORDER BY s.id) FROM worker_skills k JOIN skills s ON s.id = k.skill_id WHERE k.worker_id = u.id) AS "skillsEn",
              (SELECT string_agg(s.name_hi, ', ' ORDER BY s.id) FROM worker_skills k JOIN skills s ON s.id = k.skill_id WHERE k.worker_id = u.id) AS "skillsHi",
              (SELECT max(avg_rating)::float FROM worker_search ws WHERE ws.worker_id = u.id) AS rating,
              (SELECT max(review_count)::int FROM worker_search ws WHERE ws.worker_id = u.id) AS "reviewCount"
       FROM worker_daily_stats st
       JOIN users u ON u.id = st.worker_id
       JOIN worker_profiles wp ON wp.user_id = u.id
       LEFT JOIN areas a ON a.id = wp.area_id
       LEFT JOIN cities ci ON ci.id = wp.city_id
       WHERE st.date BETWEEN $1 AND $2 AND ($3::int IS NULL OR wp.city_id = $3)
         AND ($4::int IS NULL OR EXISTS (SELECT 1 FROM worker_skills k WHERE k.worker_id = u.id AND k.skill_id = $4))
       GROUP BY u.id, u.name, u.phone, a.name_en, a.name_hi, ci.name_en, ci.name_hi, wp.is_available
       HAVING sum(st.impressions) + sum(st.profile_views) + sum(st.reveals) > 0
       ORDER BY ${sortCol} DESC, reveals DESC, "profileViews" DESC
       LIMIT $5`,
      [r.from, r.to, q.cityId ?? null, q.skillId ?? null, Math.min(q.limit ?? 20, 100)],
    );
    return {
      ...r,
      items: rows.map((x: Record<string, never>) => ({
        ...x,
        phone: opts.showPhone ? x.phone : maskPhone(x.phone),
        viewToCallRate: pct(n(x.reveals), n(x.profileViews)),
      })),
    };
  }

  /** City ranking: demand, calls and supply side by side. */
  async cities(q: RangeQuery) {
    await this.fresh();
    const r = this.range(q);
    const rows = await this.db.query(
      `SELECT ci.id AS "cityId", ci.name_en AS "nameEn", ci.name_hi AS "nameHi", st.name_en AS "stateEn", st.name_hi AS "stateHi",
              COALESCE(m.searches,0)::int AS searches, COALESCE(m.zero,0)::int AS "zeroResults",
              COALESCE(m.reveals,0)::int AS reveals, COALESCE(m.hires,0)::int AS hires,
              COALESCE(w.listed,0)::int AS workers, COALESCE(w.new_listed,0)::int AS "newWorkers"
       FROM cities ci
       JOIN states st ON st.id = ci.state_id
       LEFT JOIN (
         SELECT city_id, sum(searches) AS searches, sum(zero_results) AS zero, sum(reveals) AS reveals, sum(hires) AS hires
         FROM daily_metrics WHERE date BETWEEN $1 AND $2 AND city_id <> 0 GROUP BY city_id
       ) m ON m.city_id = ci.id
       LEFT JOIN (
         SELECT city_id, count(*) AS listed,
                count(*) FILTER (WHERE listed_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata') AS new_listed
         FROM worker_profiles WHERE is_listed GROUP BY city_id
       ) w ON w.city_id = ci.id
       WHERE COALESCE(m.searches,0) + COALESCE(m.reveals,0) + COALESCE(w.listed,0) > 0
       ORDER BY searches DESC, reveals DESC`,
      [r.from, r.to],
    );
    return {
      ...r,
      items: rows.map((x: Record<string, number>) => ({ ...x, zeroResultRate: pct(x.zeroResults, x.searches), demandPerWorker: Math.round((x.searches / Math.max(x.workers, 1)) * 10) / 10 })),
    };
  }

  /** Most active areas: searches, calls, supply and the most-searched work in each. */
  async areas(q: RangeQuery) {
    await this.fresh();
    const r = this.range(q);
    const rows = await this.db.query(
      `WITH d AS (
         SELECT area_id, skill_id, sum(searches) AS searches
         FROM area_demand WHERE date BETWEEN $1 AND $2 AND ($4::int IS NULL OR skill_id = $4) GROUP BY area_id, skill_id
       ), top AS (
         SELECT DISTINCT ON (area_id) area_id, skill_id FROM d ORDER BY area_id, searches DESC
       ), leads AS (
         SELECT area_id, count(*) AS reveals, count(*) FILTER (WHERE customer_outcome = 'hired') AS hires
         FROM contact_leads
         WHERE area_id IS NOT NULL AND ($4::int IS NULL OR skill_id = $4)
           AND revealed_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
           AND revealed_at < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
         GROUP BY area_id
       )
       SELECT a.id AS "areaId", a.name_en AS "nameEn", a.name_hi AS "nameHi", ci.name_en AS "cityEn", ci.name_hi AS "cityHi",
              COALESCE((SELECT sum(searches) FROM d WHERE d.area_id = a.id),0)::int AS searches,
              COALESCE(l.reveals,0)::int AS reveals, COALESCE(l.hires,0)::int AS hires,
              (SELECT count(*) FROM worker_profiles wp WHERE wp.area_id = a.id AND wp.is_listed)::int AS workers,
              s.name_en AS "topSkillEn", s.name_hi AS "topSkillHi"
       FROM areas a
       JOIN cities ci ON ci.id = a.city_id
       LEFT JOIN leads l ON l.area_id = a.id
       LEFT JOIN top t ON t.area_id = a.id
       LEFT JOIN skills s ON s.id = t.skill_id
       WHERE ($3::int IS NULL OR a.city_id = $3)
       ORDER BY searches DESC, reveals DESC, a.id
       LIMIT 50`,
      [r.from, r.to, q.cityId ?? null, q.skillId ?? null],
    );
    return { ...r, items: rows.filter((x: { searches: number; reveals: number; workers: number }) => x.searches + x.reveals + x.workers > 0) };
  }

  /** Searches and calls per hour of day (IST) — when to run campaigns and expect calls. */
  async peakHours(q: RangeQuery) {
    await this.fresh();
    const r = this.range(q);
    const rows: { hour: number; searches: number; reveals: number }[] = await this.db.query(
      `SELECT hour, sum(searches)::int AS searches, sum(reveals)::int AS reveals
       FROM hourly_activity WHERE date BETWEEN $1 AND $2 AND ($3::int IS NULL OR city_id = $3)
       GROUP BY hour`,
      [r.from, r.to, q.cityId ?? null],
    );
    const byHour = new Map(rows.map((x) => [x.hour, x]));
    return { ...r, items: Array.from({ length: 24 }, (_, hour) => byHour.get(hour) ?? { hour, searches: 0, reveals: 0 }) };
  }
}
