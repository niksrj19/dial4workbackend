import { existsSync } from 'fs';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';

/**
 * Repairs listing and search for every worker: re-checks each one with the same code the app uses,
 * so `is_listed` and the search rows agree again.
 *
 * Without --apply it only REPORTS what would change and why (nothing is written):
 *   local:      npm run reindex-workers            then  npm run reindex-workers -- --apply
 *   production: docker compose exec api npm run reindex-workers:prod
 *               docker compose exec api npm run reindex-workers:prod -- --apply
 */
if (existsSync('.env')) process.loadEnvFile('.env');
process.env.JOBS_ENABLED = 'false'; // don't start the job queue for a one-off script

const MISMATCH_SQL = `
  SELECT count(*)::int AS n FROM worker_profiles w
  WHERE w.is_listed <> EXISTS (SELECT 1 FROM worker_search s WHERE s.worker_id = w.user_id)`;

async function main() {
  const { AppModule } = await import('../app.module');
  const { SearchIndexer } = await import('../modules/search/search-indexer.service');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const db = app.get(DataSource);
  const indexer = app.get(SearchIndexer);

  const { WorkersService } = await import('../modules/workers/workers.service');
  const workersService = app.get(WorkersService);
  const apply = process.argv.includes('--apply');

  const [{ n: before }] = await db.query(MISMATCH_SQL);
  const workers: { user_id: string; name: string | null; is_listed: boolean }[] = await db.query(
    `SELECT w.user_id, u.name, w.is_listed FROM worker_profiles w JOIN users u ON u.id = w.user_id ORDER BY w.created_at`,
  );
  console.log(`Workers: ${workers.length}. Listed/search mismatches now: ${before}.`);

  // What each worker's re-check would decide, and why.
  const toList: string[] = [];
  const toUnlist: string[] = [];
  const reasons = new Map<string, number>();
  for (const w of workers) {
    const ready = await workersService.isReadyToList(w.user_id);
    if (ready === null || ready === w.is_listed) continue;
    if (ready) toList.push(w.name ?? w.user_id);
    else {
      toUnlist.push(w.name ?? w.user_id);
      const c = await workersService.checklist(w.user_id);
      for (const [k, ok] of Object.entries(c)) if (!ok) reasons.set(k, (reasons.get(k) ?? 0) + 1);
    }
  }
  console.log(`Will LIST (profile complete, wrongly hidden): ${toList.length}${toList.length ? ' — ' + toList.slice(0, 20).join(', ') : ''}`);
  console.log(`Will UNLIST (profile incomplete): ${toUnlist.length}${toUnlist.length ? ' — ' + toUnlist.slice(0, 20).join(', ') : ''}`);
  if (reasons.size) console.log(`  missing: ${[...reasons].map(([k, n]) => `${k} ×${n}`).join(', ')}`);

  if (!apply) {
    console.log('Nothing changed. Run again with --apply to fix.');
  } else {
    let failed = 0;
    for (const { user_id } of workers) {
      await indexer.reindex(user_id).catch((err: unknown) => {
        failed++;
        console.error(`  ${user_id}: ${err instanceof Error ? err.message : String(err)}`);
      });
    }
    const [{ listed }] = await db.query(`SELECT count(*)::int AS listed FROM worker_profiles WHERE is_listed`);
    const [{ n: after }] = await db.query(MISMATCH_SQL);
    console.log(`Applied. Listed workers: ${listed}. Mismatches left: ${after} (workers hidden for having no plan count here). Failed: ${failed}.`);
  }
  await app.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
