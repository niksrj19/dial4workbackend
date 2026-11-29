import { MigrationInterface, QueryRunner } from 'typeorm';

/** The city a person searches in (customers) — set once, changeable in Account. */
export class UserLocation1764600000000 implements MigrationInterface {
  name = 'UserLocation1764600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE users ADD COLUMN state_id int REFERENCES states(id) ON DELETE SET NULL`);
    await q.query(`ALTER TABLE users ADD COLUMN city_id int REFERENCES cities(id) ON DELETE SET NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE users DROP COLUMN IF EXISTS city_id`);
    await q.query(`ALTER TABLE users DROP COLUMN IF EXISTS state_id`);
  }
}
