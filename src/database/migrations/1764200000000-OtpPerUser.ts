import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phone verification for signed-in (Google) users: remember which account asked for each OTP,
 * so we can cap OTPs per account per day (protects the WhatsApp bill from abuse) and bind a
 * code to the account that requested it.
 */
export class OtpPerUser1764200000000 implements MigrationInterface {
  name = 'OtpPerUser1764200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE otp_requests ADD COLUMN user_id uuid REFERENCES users(id) ON DELETE CASCADE`);
    await q.query(`CREATE INDEX otp_requests_user_time ON otp_requests (user_id, created_at) WHERE user_id IS NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS otp_requests_user_time`);
    await q.query(`ALTER TABLE otp_requests DROP COLUMN IF EXISTS user_id`);
  }
}
