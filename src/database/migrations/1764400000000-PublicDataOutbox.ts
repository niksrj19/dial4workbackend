import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Outbox for "public data changed" (locations, catalog, agreement). Every change — from the admin
 * portal or a script — adds a row; the API then clears its read cache and tells the frontend to
 * drop its cached copy, retrying until the frontend confirms.
 */
export class PublicDataOutbox1764400000000 implements MigrationInterface {
  name = 'PublicDataOutbox1764400000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE public_data_changes (
        id            bigserial PRIMARY KEY,
        tag           varchar(20) NOT NULL CHECK (tag IN ('locations', 'catalog', 'agreements')),
        created_at    timestamptz NOT NULL DEFAULT now(),
        attempts      int NOT NULL DEFAULT 0,
        last_error    text,
        processed_at  timestamptz
      )`);
    await q.query(`CREATE INDEX public_data_changes_pending_idx ON public_data_changes (id) WHERE processed_at IS NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS public_data_changes`);
  }
}
