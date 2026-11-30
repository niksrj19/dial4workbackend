import dataSource from '../data-source';

/**
 * Fresh start: removes every customer and worker and everything they created — profiles, leads,
 * reviews, referrals, payments, notifications, analytics. Keeps reference data (locations,
 * categories, skills, agreements, plans, settings) and staff accounts (admins keep their roles).
 *
 * Cannot run by accident: you must name the database you mean to wipe.
 *
 *   local:      RESET_CONFIRM=marketplace npm run reset-data
 *   production: docker compose exec -e RESET_CONFIRM=<DB_NAME> api npm run reset-data:prod
 *
 * Take a backup first (pg_dump). There is no undo.
 */

/** Everything users create. Reference tables are deliberately not listed. */
const USER_DATA_TABLES = [
  'review_reports',
  'reviews',
  'contact_leads',
  'payment_events',
  'ledger_entries',
  'payments',
  'subscriptions',
  'lead_bonuses',
  'referrals',
  'referral_codes',
  'worker_search',
  'worker_skills',
  'worker_profiles',
  'notifications',
  'message_logs',
  'otp_requests',
  'user_devices',
  'events',
  'worker_daily_stats',
  'daily_metrics',
  'hourly_activity',
  'area_demand',
  'search_terms_daily',
  'public_data_changes',
  'admin_audit_log',
];

async function main() {
  const db = await dataSource.initialize();
  const [{ name }] = await db.query(`SELECT current_database() AS name`);
  if (process.env.RESET_CONFIRM !== name) {
    console.error(`Refusing to run. This wipes all user data in database "${name}".`);
    console.error(`To go ahead, run it again with RESET_CONFIRM=${name}`);
    await db.destroy();
    process.exit(1);
  }

  const before = await counts(db);
  await db.transaction(async (em) => {
    await em.query(`TRUNCATE ${USER_DATA_TABLES.join(', ')} RESTART IDENTITY`);
    await em.query(`UPDATE agreements SET published_by = NULL`);
    await em.query(`UPDATE app_settings SET updated_by = NULL`);
    // Non-staff users go; their logins, consents and acceptances cascade with them.
    await em.query(
      `DELETE FROM users WHERE NOT (roles && ARRAY['ops_admin', 'analyst', 'super_admin']::text[])`,
    );
  });
  const after = await counts(db);
  console.log(`Database "${name}" reset.`);
  console.log(`Users: ${before.users} → ${after.users} (staff kept)`);
  console.log(`Workers: ${before.workers} → ${after.workers}, leads: ${before.leads} → ${after.leads}, payments: ${before.payments} → ${after.payments}`);
  console.log('Kept: locations, categories, skills, agreements, plans and settings.');
  await db.destroy();
}

async function counts(db: typeof dataSource) {
  const [row] = await db.query(
    `SELECT (SELECT count(*) FROM users)::int AS users, (SELECT count(*) FROM worker_profiles)::int AS workers,
            (SELECT count(*) FROM contact_leads)::int AS leads, (SELECT count(*) FROM payments)::int AS payments`,
  );
  return row as { users: number; workers: number; leads: number; payments: number };
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
