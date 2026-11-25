import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 1 schema. Written as plain SQL so every index, constraint and PostGIS column is
 * visible in one place. Later changes go in new migration files — never edit this one
 * after it has run anywhere.
 */
export class InitialSchema1764000000000 implements MigrationInterface {
  name = 'InitialSchema1764000000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE EXTENSION IF NOT EXISTS postgis`);
    await q.query(`CREATE EXTENSION IF NOT EXISTS btree_gist`);
    await q.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);

    // ---------------------------------------------------------------- users & auth
    await q.query(`
      CREATE TABLE users (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name               varchar(120),
        phone              varchar(16) UNIQUE,
        phone_verified_at  timestamptz,
        email              varchar(254) UNIQUE,
        photo_url          text,
        roles              text[] NOT NULL DEFAULT '{}',
        preferred_language varchar(2) NOT NULL DEFAULT 'hi' CHECK (preferred_language IN ('hi','en')),
        status             varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
        created_at         timestamptz NOT NULL DEFAULT now(),
        updated_at         timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX users_roles_gin ON users USING GIN (roles)`);

    await q.query(`
      CREATE TABLE auth_identities (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider     varchar(16) NOT NULL CHECK (provider IN ('phone','google')),
        provider_uid varchar(255) NOT NULL,
        verified_at  timestamptz NOT NULL DEFAULT now(),
        created_at   timestamptz NOT NULL DEFAULT now(),
        UNIQUE (provider, provider_uid)
      )`);
    await q.query(`CREATE INDEX auth_identities_user ON auth_identities (user_id)`);

    await q.query(`
      CREATE TABLE otp_requests (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        phone       varchar(16) NOT NULL,
        code_hash   varchar(64) NOT NULL,
        purpose     varchar(16) NOT NULL DEFAULT 'login' CHECK (purpose IN ('login','link')),
        attempts    smallint NOT NULL DEFAULT 0,
        ip          varchar(64),
        expires_at  timestamptz NOT NULL,
        consumed_at timestamptz,
        created_at  timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX otp_requests_phone_created ON otp_requests (phone, created_at DESC)`);

    await q.query(`
      CREATE TABLE refresh_tokens (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash  varchar(64) NOT NULL UNIQUE,
        family_id   uuid NOT NULL,
        user_agent  text,
        expires_at  timestamptz NOT NULL,
        revoked_at  timestamptz,
        replaced_by uuid,
        created_at  timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX refresh_tokens_user ON refresh_tokens (user_id)`);
    await q.query(`CREATE INDEX refresh_tokens_family ON refresh_tokens (family_id)`);

    await q.query(`
      CREATE TABLE user_devices (
        id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        device_id  varchar(128) NOT NULL,
        user_agent text,
        ip         varchar(64),
        first_seen timestamptz NOT NULL DEFAULT now(),
        last_seen  timestamptz NOT NULL DEFAULT now(),
        UNIQUE (user_id, device_id)
      )`);
    await q.query(`CREATE INDEX user_devices_device ON user_devices (device_id)`);

    // ---------------------------------------------------------------- locations
    await q.query(`
      CREATE TABLE states (
        id      serial PRIMARY KEY,
        code    varchar(8) NOT NULL UNIQUE,
        name_en varchar(80) NOT NULL,
        name_hi varchar(80) NOT NULL
      )`);
    await q.query(`
      CREATE TABLE cities (
        id       serial PRIMARY KEY,
        state_id int NOT NULL REFERENCES states(id),
        name_en  varchar(80) NOT NULL,
        name_hi  varchar(80) NOT NULL,
        UNIQUE (state_id, name_en)
      )`);
    await q.query(`
      CREATE TABLE areas (
        id       serial PRIMARY KEY,
        city_id  int NOT NULL REFERENCES cities(id),
        name_en  varchar(120) NOT NULL,
        name_hi  varchar(120) NOT NULL,
        location geography(Point, 4326),
        UNIQUE (city_id, name_en)
      )`);

    // ---------------------------------------------------------------- catalog
    await q.query(`
      CREATE TABLE categories (
        id         serial PRIMARY KEY,
        slug       varchar(60) NOT NULL UNIQUE,
        name_en    varchar(80) NOT NULL,
        name_hi    varchar(80) NOT NULL,
        icon       varchar(60),
        sort_order int NOT NULL DEFAULT 0,
        is_active  boolean NOT NULL DEFAULT true
      )`);
    await q.query(`
      CREATE TABLE skills (
        id          serial PRIMARY KEY,
        category_id int NOT NULL REFERENCES categories(id),
        slug        varchar(60) NOT NULL UNIQUE,
        name_en     varchar(80) NOT NULL,
        name_hi     varchar(80) NOT NULL,
        is_active   boolean NOT NULL DEFAULT true
      )`);
    await q.query(`
      CREATE TABLE skill_synonyms (
        id       serial PRIMARY KEY,
        skill_id int NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
        term     varchar(80) NOT NULL,
        UNIQUE (skill_id, term)
      )`);

    // ---------------------------------------------------------------- workers
    await q.query(`
      CREATE TABLE worker_profiles (
        user_id          uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        bio              varchar(500),
        experience_band  varchar(8) CHECK (experience_band IN ('lt1','1-3','3-5','5-10','10+')),
        state_id         int REFERENCES states(id),
        city_id          int REFERENCES cities(id),
        area_id          int REFERENCES areas(id),
        location         geography(Point, 4326),
        travel_radius_km smallint NOT NULL DEFAULT 10 CHECK (travel_radius_km BETWEEN 1 AND 100),
        is_available     boolean NOT NULL DEFAULT true,
        is_listed        boolean NOT NULL DEFAULT false,
        listed_at        timestamptz,
        created_at       timestamptz NOT NULL DEFAULT now(),
        updated_at       timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`
      CREATE TABLE worker_skills (
        worker_id  uuid NOT NULL REFERENCES worker_profiles(user_id) ON DELETE CASCADE,
        skill_id   int NOT NULL REFERENCES skills(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (worker_id, skill_id)
      )`);

    // Flat, read-only copy for fast search — one row per worker per skill.
    await q.query(`
      CREATE TABLE worker_search (
        worker_id       uuid NOT NULL REFERENCES worker_profiles(user_id) ON DELETE CASCADE,
        skill_id        int NOT NULL REFERENCES skills(id),
        category_id     int NOT NULL,
        state_id        int NOT NULL,
        city_id         int NOT NULL,
        area_id         int NOT NULL,
        location        geography(Point, 4326),
        name            varchar(120),
        photo_url       text,
        experience_band varchar(8),
        avg_rating      numeric(3,2) NOT NULL DEFAULT 0,
        review_count    int NOT NULL DEFAULT 0,
        verified_jobs   int NOT NULL DEFAULT 0,
        rating_score    numeric(4,3) NOT NULL DEFAULT 0,
        is_available    boolean NOT NULL DEFAULT true,
        updated_at      timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (worker_id, skill_id)
      )`);
    await q.query(`CREATE INDEX ws_skill_geo ON worker_search USING GIST (skill_id, location)`);
    await q.query(`CREATE INDEX ws_city_skill_score ON worker_search (city_id, skill_id, rating_score DESC)`);
    await q.query(`CREATE INDEX ws_area_skill_score ON worker_search (area_id, skill_id, rating_score DESC)`);
    await q.query(`CREATE INDEX ws_state_skill_score ON worker_search (state_id, skill_id, rating_score DESC)`);

    // ---------------------------------------------------------------- agreements & consent
    await q.query(`
      CREATE TABLE agreements (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        type         varchar(32) NOT NULL CHECK (type IN ('worker_partner','privacy')),
        version      varchar(16) NOT NULL,
        language     varchar(2) NOT NULL CHECK (language IN ('hi','en')),
        summary      jsonb NOT NULL DEFAULT '[]',
        content      text NOT NULL,
        content_hash varchar(64) NOT NULL,
        is_current   boolean NOT NULL DEFAULT false,
        published_by uuid REFERENCES users(id),
        published_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (type, version, language)
      )`);
    await q.query(
      `CREATE UNIQUE INDEX agreements_one_current ON agreements (type, language) WHERE is_current`,
    );
    await q.query(`
      CREATE TABLE agreement_acceptances (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        agreement_id uuid NOT NULL REFERENCES agreements(id),
        content_hash varchar(64) NOT NULL,
        ip           varchar(64),
        user_agent   text,
        accepted_at  timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX agreement_acceptances_user ON agreement_acceptances (user_id, accepted_at DESC)`);
    await q.query(`
      CREATE TABLE consents (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        purpose      varchar(32) NOT NULL CHECK (purpose IN ('show_phone','show_photo','analytics','marketing_email')),
        granted      boolean NOT NULL,
        granted_at   timestamptz,
        withdrawn_at timestamptz,
        updated_at   timestamptz NOT NULL DEFAULT now(),
        UNIQUE (user_id, purpose)
      )`);

    // ---------------------------------------------------------------- leads & reviews
    await q.query(`
      CREATE TABLE contact_leads (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        customer_id         uuid NOT NULL REFERENCES users(id),
        worker_id           uuid NOT NULL REFERENCES worker_profiles(user_id),
        skill_id            int NOT NULL REFERENCES skills(id),
        area_id             int REFERENCES areas(id),
        revealed_at         timestamptz NOT NULL DEFAULT now(),
        customer_outcome    varchar(16) CHECK (customer_outcome IN ('hired','not_hired','not_reached')),
        outcome_at          timestamptz,
        worker_confirmed    boolean,
        worker_confirmed_at timestamptz,
        followup_sent_at    timestamptz,
        CHECK (customer_id <> worker_id)
      )`);
    await q.query(`CREATE INDEX contact_leads_customer ON contact_leads (customer_id, revealed_at DESC)`);
    await q.query(`CREATE INDEX contact_leads_worker ON contact_leads (worker_id, revealed_at DESC)`);

    await q.query(`
      CREATE TABLE reviews (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        lead_id          uuid NOT NULL UNIQUE REFERENCES contact_leads(id),
        customer_id      uuid NOT NULL REFERENCES users(id),
        worker_id        uuid NOT NULL REFERENCES worker_profiles(user_id),
        stars            smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
        tags             text[] NOT NULL DEFAULT '{}',
        comment          varchar(1000),
        is_verified      boolean NOT NULL DEFAULT false,
        weight           numeric(3,2) NOT NULL DEFAULT 0.6,
        status           varchar(16) NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden')),
        worker_reply     varchar(1000),
        worker_replied_at timestamptz,
        created_at       timestamptz NOT NULL DEFAULT now(),
        edited_at        timestamptz
      )`);
    await q.query(`CREATE INDEX reviews_worker ON reviews (worker_id, created_at DESC)`);

    await q.query(`
      CREATE TABLE review_reports (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        review_id   uuid NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
        reported_by uuid NOT NULL REFERENCES users(id),
        reason      varchar(500) NOT NULL,
        status      varchar(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open','kept','hidden')),
        resolved_by uuid REFERENCES users(id),
        resolved_at timestamptz,
        created_at  timestamptz NOT NULL DEFAULT now(),
        UNIQUE (review_id, reported_by)
      )`);
    await q.query(`CREATE INDEX review_reports_status ON review_reports (status, created_at)`);

    // ---------------------------------------------------------------- payments (built, off by default)
    await q.query(`
      CREATE TABLE plans (
        id            serial PRIMARY KEY,
        code          varchar(32) NOT NULL UNIQUE,
        name_en       varchar(80) NOT NULL,
        name_hi       varchar(80) NOT NULL,
        price_paise   int NOT NULL CHECK (price_paise >= 0),
        duration_days int NOT NULL CHECK (duration_days > 0),
        lead_credits  int,
        is_active     boolean NOT NULL DEFAULT true
      )`);
    await q.query(`
      CREATE TABLE subscriptions (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        worker_id    uuid NOT NULL REFERENCES worker_profiles(user_id),
        plan_id      int NOT NULL REFERENCES plans(id),
        status       varchar(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','expired','cancelled')),
        starts_at    timestamptz,
        ends_at      timestamptz,
        credits_left int,
        created_at   timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX subscriptions_worker ON subscriptions (worker_id, status)`);
    await q.query(`
      CREATE TABLE payments (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        subscription_id     uuid NOT NULL REFERENCES subscriptions(id),
        worker_id           uuid NOT NULL REFERENCES users(id),
        razorpay_order_id   varchar(64) NOT NULL UNIQUE,
        razorpay_payment_id varchar(64) UNIQUE,
        amount_paise        int NOT NULL,
        currency            varchar(3) NOT NULL DEFAULT 'INR',
        status              varchar(16) NOT NULL DEFAULT 'created' CHECK (status IN ('created','paid','failed')),
        raw                 jsonb,
        created_at          timestamptz NOT NULL DEFAULT now(),
        updated_at          timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`
      CREATE TABLE ledger_entries (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        payment_id   uuid NOT NULL REFERENCES payments(id),
        account      varchar(32) NOT NULL,
        direction    varchar(6) NOT NULL CHECK (direction IN ('debit','credit')),
        amount_paise int NOT NULL CHECK (amount_paise >= 0),
        created_at   timestamptz NOT NULL DEFAULT now()
      )`);

    // ---------------------------------------------------------------- settings & secrets
    await q.query(`
      CREATE TABLE app_settings (
        key        varchar(64) PRIMARY KEY,
        value      jsonb NOT NULL,
        updated_by uuid REFERENCES users(id),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`
      INSERT INTO app_settings (key, value) VALUES
        ('payments_enabled', 'false'),
        ('payments_mode', '"test"'),
        ('reveal_daily_limit', '20'),
        ('default_search_radius_km', '10'),
        ('lead_followup_hours', '24'),
        ('rating_prior_mean', '4.2'),
        ('rating_prior_weight', '10'),
        ('free_leads_per_month', '5')`);
    await q.query(`
      CREATE TABLE integration_secrets (
        id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        provider   varchar(32) NOT NULL,
        mode       varchar(8) NOT NULL CHECK (mode IN ('test','live')),
        name       varchar(32) NOT NULL,
        ciphertext text NOT NULL,
        iv         varchar(32) NOT NULL,
        auth_tag   varchar(32) NOT NULL,
        last4      varchar(4) NOT NULL,
        updated_by uuid REFERENCES users(id),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (provider, mode, name)
      )`);

    // ---------------------------------------------------------------- notifications
    await q.query(`
      CREATE TABLE notifications (
        id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type       varchar(48) NOT NULL,
        title_en   varchar(160) NOT NULL,
        title_hi   varchar(160) NOT NULL,
        body_en    varchar(500),
        body_hi    varchar(500),
        data       jsonb NOT NULL DEFAULT '{}',
        read_at    timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX notifications_user ON notifications (user_id, created_at DESC)`);
    await q.query(`
      CREATE TABLE message_logs (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        channel      varchar(16) NOT NULL CHECK (channel IN ('whatsapp','email','console')),
        recipient    varchar(254) NOT NULL,
        template     varchar(64) NOT NULL,
        status       varchar(16) NOT NULL CHECK (status IN ('sent','failed')),
        provider_ref varchar(128),
        error        text,
        created_at   timestamptz NOT NULL DEFAULT now()
      )`);

    // ---------------------------------------------------------------- analytics
    await q.query(`
      CREATE TABLE events (
        id          bigserial,
        occurred_at timestamptz NOT NULL DEFAULT now(),
        event_name  varchar(64) NOT NULL,
        user_id     uuid,
        anon_id     varchar(128),
        session_id  varchar(128),
        role        varchar(16),
        lang        varchar(2),
        state_id    int,
        city_id     int,
        area_id     int,
        skill_id    int,
        worker_id   uuid,
        props       jsonb NOT NULL DEFAULT '{}',
        PRIMARY KEY (id, occurred_at)
      ) PARTITION BY RANGE (occurred_at)`);
    // Default partition catches everything; a monthly job can add per-month partitions later.
    await q.query(`CREATE TABLE events_default PARTITION OF events DEFAULT`);
    await q.query(`CREATE INDEX events_occurred_brin ON events USING BRIN (occurred_at)`);
    await q.query(`CREATE INDEX events_name_time ON events (event_name, occurred_at)`);
    await q.query(`CREATE INDEX events_worker_time ON events (worker_id, occurred_at) WHERE worker_id IS NOT NULL`);

    await q.query(`
      CREATE TABLE daily_metrics (
        date          date NOT NULL,
        city_id       int NOT NULL DEFAULT 0,
        skill_id      int NOT NULL DEFAULT 0,
        searches      int NOT NULL DEFAULT 0,
        zero_results  int NOT NULL DEFAULT 0,
        profile_views int NOT NULL DEFAULT 0,
        reveals       int NOT NULL DEFAULT 0,
        call_taps     int NOT NULL DEFAULT 0,
        hires         int NOT NULL DEFAULT 0,
        reviews       int NOT NULL DEFAULT 0,
        signups       int NOT NULL DEFAULT 0,
        PRIMARY KEY (date, city_id, skill_id)
      )`);
    await q.query(`
      CREATE TABLE worker_daily_stats (
        date          date NOT NULL,
        worker_id     uuid NOT NULL,
        impressions   int NOT NULL DEFAULT 0,
        profile_views int NOT NULL DEFAULT 0,
        reveals       int NOT NULL DEFAULT 0,
        call_taps     int NOT NULL DEFAULT 0,
        hires         int NOT NULL DEFAULT 0,
        PRIMARY KEY (date, worker_id)
      )`);
    await q.query(`
      CREATE TABLE area_demand (
        date           date NOT NULL,
        area_id        int NOT NULL,
        skill_id       int NOT NULL,
        searches       int NOT NULL DEFAULT 0,
        workers_listed int NOT NULL DEFAULT 0,
        PRIMARY KEY (date, area_id, skill_id)
      )`);
    await q.query(`
      CREATE TABLE search_terms_daily (
        date              date NOT NULL,
        city_id           int NOT NULL DEFAULT 0,
        term              varchar(80) NOT NULL,
        count             int NOT NULL DEFAULT 0,
        zero_result_count int NOT NULL DEFAULT 0,
        PRIMARY KEY (date, city_id, term)
      )`);

    // ---------------------------------------------------------------- referrals (how workers found us)
    await q.query(`
      CREATE TABLE referral_codes (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        code          varchar(32) NOT NULL UNIQUE,
        type          varchar(16) NOT NULL CHECK (type IN ('worker','campaign','agent')),
        owner_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
        channel       varchar(24) CHECK (channel IN ('friend','whatsapp','poster','field_agent','social','partner','other')),
        label         varchar(120),
        is_active     boolean NOT NULL DEFAULT true,
        created_by    uuid REFERENCES users(id),
        created_at    timestamptz NOT NULL DEFAULT now()
      )`);
    // A worker has at most one personal code.
    await q.query(
      `CREATE UNIQUE INDEX referral_codes_one_per_worker ON referral_codes (owner_user_id) WHERE type = 'worker'`,
    );
    await q.query(`
      CREATE TABLE referrals (
        id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        referred_user_id      uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        code_id               uuid REFERENCES referral_codes(id),
        referrer_user_id      uuid REFERENCES users(id) ON DELETE SET NULL,
        channel               varchar(24) NOT NULL CHECK (channel IN ('friend','whatsapp','poster','field_agent','social','partner','other')),
        self_reported         boolean NOT NULL DEFAULT false,
        qualified_at          timestamptz,
        created_at            timestamptz NOT NULL DEFAULT now(),
        CHECK (referrer_user_id IS NULL OR referrer_user_id <> referred_user_id)
      )`);
    await q.query(`CREATE INDEX referrals_code ON referrals (code_id, created_at)`);
    await q.query(`CREATE INDEX referrals_referrer ON referrals (referrer_user_id) WHERE referrer_user_id IS NOT NULL`);

    // ---------------------------------------------------------------- admin
    await q.query(`
      CREATE TABLE admin_audit_log (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        admin_id    uuid NOT NULL REFERENCES users(id),
        action      varchar(64) NOT NULL,
        target_type varchar(32),
        target_id   varchar(64),
        meta        jsonb NOT NULL DEFAULT '{}',
        ip          varchar(64),
        created_at  timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX admin_audit_log_time ON admin_audit_log (created_at DESC)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    const tables = [
      'admin_audit_log', 'referrals', 'referral_codes', 'search_terms_daily', 'area_demand', 'worker_daily_stats', 'daily_metrics',
      'events', 'message_logs', 'notifications', 'integration_secrets', 'app_settings',
      'ledger_entries', 'payments', 'subscriptions', 'plans', 'review_reports', 'reviews',
      'contact_leads', 'consents', 'agreement_acceptances', 'agreements', 'worker_search',
      'worker_skills', 'worker_profiles', 'skill_synonyms', 'skills', 'categories', 'areas',
      'cities', 'states', 'user_devices', 'refresh_tokens', 'otp_requests', 'auth_identities', 'users',
    ];
    for (const t of tables) await q.query(`DROP TABLE IF EXISTS ${t} CASCADE`);
  }
}
