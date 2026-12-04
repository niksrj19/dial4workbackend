import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A counter per user that every access token carries. Raising it (suspend, admin role change)
 * makes every token issued before that moment stop working on the next API call.
 */
export class SessionVersion1764800000000 implements MigrationInterface {
  name = 'SessionVersion1764800000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE users ADD COLUMN session_version int NOT NULL DEFAULT 0`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE users DROP COLUMN IF EXISTS session_version`);
  }
}
