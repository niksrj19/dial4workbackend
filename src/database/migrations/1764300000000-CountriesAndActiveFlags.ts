import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Admin-managed locations: countries above states, and an is_active switch on every level so an
 * admin can hide a place from the pickers without deleting it (workers already there keep it).
 *
 * Existing states (dev / staging databases) are attached to India, created only in that case.
 * An empty production database gets no country row: the admin adds countries from the portal.
 */
export class CountriesAndActiveFlags1764300000000 implements MigrationInterface {
  name = 'CountriesAndActiveFlags1764300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE countries (
        id         serial PRIMARY KEY,
        code       varchar(3) NOT NULL UNIQUE,
        name_en    varchar(80) NOT NULL,
        name_hi    varchar(80) NOT NULL,
        is_active  boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);

    await q.query(`ALTER TABLE states ADD COLUMN country_id int REFERENCES countries(id)`);
    const [{ count }] = await q.query(`SELECT count(*)::int AS count FROM states`);
    if (count > 0) {
      await q.query(`INSERT INTO countries (code, name_en, name_hi) VALUES ('IN', 'India', 'भारत')`);
      await q.query(`UPDATE states SET country_id = (SELECT id FROM countries WHERE code = 'IN')`);
    }
    await q.query(`ALTER TABLE states ALTER COLUMN country_id SET NOT NULL`);

    // State codes only need to be unique inside their country.
    await q.query(`ALTER TABLE states DROP CONSTRAINT IF EXISTS states_code_key`);
    await q.query(`ALTER TABLE states ADD CONSTRAINT states_country_code_key UNIQUE (country_id, code)`);
    await q.query(`ALTER TABLE states ADD CONSTRAINT states_country_name_key UNIQUE (country_id, name_en)`);

    for (const t of ['states', 'cities', 'areas']) {
      await q.query(`ALTER TABLE ${t} ADD COLUMN is_active boolean NOT NULL DEFAULT true`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const t of ['areas', 'cities', 'states']) {
      await q.query(`ALTER TABLE ${t} DROP COLUMN IF EXISTS is_active`);
    }
    await q.query(`ALTER TABLE states DROP CONSTRAINT IF EXISTS states_country_name_key`);
    await q.query(`ALTER TABLE states DROP CONSTRAINT IF EXISTS states_country_code_key`);
    await q.query(`ALTER TABLE states ADD CONSTRAINT states_code_key UNIQUE (code)`);
    await q.query(`ALTER TABLE states DROP COLUMN IF EXISTS country_id`);
    await q.query(`DROP TABLE IF EXISTS countries`);
  }
}
