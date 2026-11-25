import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Admin analytics v2:
 *  - hourly_activity: searches / reveals per IST hour, for the "busiest hours" chart.
 *  - indexes so dashboard queries over leads and workers stay fast as data grows.
 */
export class AnalyticsInsights1764100000000 implements MigrationInterface {
  name = 'AnalyticsInsights1764100000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE hourly_activity (
        date     date NOT NULL,
        hour     smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
        city_id  int NOT NULL DEFAULT 0,
        searches int NOT NULL DEFAULT 0,
        reveals  int NOT NULL DEFAULT 0,
        PRIMARY KEY (date, hour, city_id)
      )`);
    await q.query(`CREATE INDEX contact_leads_revealed ON contact_leads (revealed_at)`);
    await q.query(`CREATE INDEX worker_profiles_city_listed ON worker_profiles (city_id) WHERE is_listed`);
    await q.query(`CREATE INDEX worker_daily_stats_date ON worker_daily_stats (date)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS worker_daily_stats_date`);
    await q.query(`DROP INDEX IF EXISTS worker_profiles_city_listed`);
    await q.query(`DROP INDEX IF EXISTS contact_leads_revealed`);
    await q.query(`DROP TABLE IF EXISTS hourly_activity`);
  }
}
