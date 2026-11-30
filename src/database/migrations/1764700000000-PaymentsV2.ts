import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Payments as launched:
 *  - Razorpay keys come from .env only → the encrypted key table and payments_mode go.
 *  - 50 free leads in total (not per month) + referral bonus leads, both admin settings.
 *  - Monthly ₹25 / yearly ₹250 plans, stacked on top of each other.
 *  - Payment states for the 3-try confirmation, review and admin refunds, with a history.
 */
export class PaymentsV21764700000000 implements MigrationInterface {
  name = 'PaymentsV21764700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS integration_secrets`);

    await q.query(`DELETE FROM app_settings WHERE key IN ('payments_mode', 'free_leads_per_month')`);
    await q.query(`INSERT INTO app_settings (key, value) VALUES ('free_leads_total', '50'), ('referral_bonus_leads', '10') ON CONFLICT (key) DO NOTHING`);

    await q.query(`ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check`);
    await q.query(`ALTER TABLE payments ADD CONSTRAINT payments_status_check
      CHECK (status IN ('created','paid','failed','expired','review','refund_pending','refunded'))`);
    await q.query(`ALTER TABLE payments
      ADD COLUMN plan_id int REFERENCES plans(id),
      ADD COLUMN paid_at timestamptz,
      ADD COLUMN check_attempts int NOT NULL DEFAULT 0,
      ADD COLUMN next_check_at timestamptz,
      ADD COLUMN last_error text,
      ADD COLUMN refund_id varchar(64) UNIQUE,
      ADD COLUMN refunded_at timestamptz,
      ADD COLUMN refund_reason text,
      ADD COLUMN refunded_by uuid REFERENCES users(id) ON DELETE SET NULL`);
    await q.query(`CREATE INDEX payments_to_check ON payments (next_check_at) WHERE status IN ('created', 'refund_pending')`);
    await q.query(`CREATE INDEX payments_worker ON payments (worker_id, created_at DESC)`);
    await q.query(`CREATE INDEX payments_status ON payments (status, created_at DESC)`);

    await q.query(`ALTER TABLE subscriptions ADD COLUMN reminded_at timestamptz`);
    await q.query(`CREATE INDEX subscriptions_worker_ends ON subscriptions (worker_id, ends_at) WHERE status = 'active'`);

    await q.query(`
      CREATE TABLE payment_events (
        id          bigserial PRIMARY KEY,
        payment_id  uuid NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
        type        varchar(32) NOT NULL,
        source      varchar(16) NOT NULL,
        detail      jsonb,
        created_at  timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX payment_events_payment ON payment_events (payment_id, id)`);

    await q.query(`
      CREATE TABLE lead_bonuses (
        id          bigserial PRIMARY KEY,
        worker_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        referral_id uuid UNIQUE REFERENCES referrals(id) ON DELETE SET NULL,
        leads       int NOT NULL CHECK (leads > 0),
        reason      varchar(24) NOT NULL DEFAULT 'referral',
        created_at  timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX lead_bonuses_worker ON lead_bonuses (worker_id)`);

    /** Which allowance a lead used: free (counts toward the 50 + bonus), plan, or free_mode (payments off). */
    await q.query(`ALTER TABLE contact_leads ADD COLUMN credit_source varchar(10) CHECK (credit_source IN ('free','plan','free_mode'))`);

    await q.query(`
      INSERT INTO plans (code, name_en, name_hi, price_paise, duration_days, lead_credits) VALUES
        ('monthly', 'Monthly', 'मासिक', 2500, 30, NULL),
        ('yearly', 'Yearly', 'वार्षिक', 25000, 365, NULL)
      ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en, name_hi = EXCLUDED.name_hi, price_paise = EXCLUDED.price_paise,
        duration_days = EXCLUDED.duration_days, lead_credits = NULL, is_active = true`);
    // Old example plans from the first seed (₹0, credit packs) are switched off.
    await q.query(`UPDATE plans SET is_active = false WHERE code NOT IN ('monthly', 'yearly')`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE contact_leads DROP COLUMN IF EXISTS credit_source`);
    await q.query(`DROP TABLE IF EXISTS lead_bonuses`);
    await q.query(`DROP TABLE IF EXISTS payment_events`);
    await q.query(`DROP INDEX IF EXISTS subscriptions_worker_ends`);
    await q.query(`ALTER TABLE subscriptions DROP COLUMN IF EXISTS reminded_at`);
    await q.query(`DROP INDEX IF EXISTS payments_status`);
    await q.query(`DROP INDEX IF EXISTS payments_worker`);
    await q.query(`DROP INDEX IF EXISTS payments_to_check`);
    await q.query(`ALTER TABLE payments
      DROP COLUMN IF EXISTS refunded_by, DROP COLUMN IF EXISTS refund_reason, DROP COLUMN IF EXISTS refunded_at,
      DROP COLUMN IF EXISTS refund_id, DROP COLUMN IF EXISTS last_error, DROP COLUMN IF EXISTS next_check_at,
      DROP COLUMN IF EXISTS check_attempts, DROP COLUMN IF EXISTS paid_at, DROP COLUMN IF EXISTS plan_id`);
    await q.query(`UPDATE payments SET status = 'failed' WHERE status NOT IN ('created','paid','failed')`);
    await q.query(`ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check`);
    await q.query(`ALTER TABLE payments ADD CONSTRAINT payments_status_check CHECK (status IN ('created','paid','failed'))`);
    await q.query(`DELETE FROM app_settings WHERE key IN ('free_leads_total', 'referral_bonus_leads')`);
    await q.query(`INSERT INTO app_settings (key, value) VALUES ('payments_mode', '"test"'), ('free_leads_per_month', '5') ON CONFLICT DO NOTHING`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS integration_secrets (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider varchar(32) NOT NULL,
        mode varchar(8) NOT NULL CHECK (mode IN ('test','live')), name varchar(32) NOT NULL,
        ciphertext text NOT NULL, iv varchar(32) NOT NULL, auth_tag varchar(32) NOT NULL, last4 varchar(4) NOT NULL,
        updated_by uuid REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (provider, mode, name)
      )`);
  }
}
