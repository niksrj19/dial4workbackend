import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Marks emails that come from Google sign-in (Google only gives verified emails). Such an email
 * is the account's identity: the person cannot change or remove it in the app.
 */
export class EmailVerified1764500000000 implements MigrationInterface {
  name = 'EmailVerified1764500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE users ADD COLUMN email_verified_at timestamptz`);
    await q.query(`
      UPDATE users SET email_verified_at = now()
      WHERE email IS NOT NULL AND id IN (SELECT user_id FROM auth_identities WHERE provider = 'google')`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE users DROP COLUMN IF EXISTS email_verified_at`);
  }
}
