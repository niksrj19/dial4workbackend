import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { CacheService } from '../../common/cache/cache.service';
import type { AppConfig } from '../../config/configuration';
import { JobsService } from '../jobs/jobs.service';

/** Lists the app shows to everyone and that change rarely. Also the frontend's cache tags. */
export type PublicDataTag = 'locations' | 'catalog' | 'agreements';

/** Cache keys for a tag start with this, e.g. "locations:states:1". */
export const cacheKey = (tag: PublicDataTag, ...parts: (string | number)[]) => [tag, ...parts].join(':');

const DRAIN_JOB = 'public-data.drain';
/** Give up telling the frontend after this many tries (its own cache expires on its own anyway). */
const MAX_ATTEMPTS = 30;

/**
 * Keeps cached copies of public data in step with the database (transactional outbox):
 *
 * 1. Whoever changes locations / catalog / the agreement calls `changed(tag)` — or, outside the
 *    API (scripts), inserts a row into public_data_changes.
 * 2. `drain()` picks up pending rows: clears this API's read cache for the tag and asks the
 *    frontend to drop its cached copy. Rows stay pending (and are retried) until the frontend
 *    answers OK. It runs straight after an admin change and every minute as a safety net.
 *
 * With several API containers each would hold its own cache: move CacheService to Redis then.
 */
@Injectable()
export class PublicDataService implements OnModuleInit {
  private readonly logger = new Logger(PublicDataService.name);
  private draining: Promise<void> | null = null;
  private again = false;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly cache: CacheService,
    private readonly jobs: JobsService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  onModuleInit() {
    this.jobs.register(DRAIN_JOB, () => this.drain());
    this.jobs.scheduleCron(DRAIN_JOB, '* * * * *');
  }

  /**
   * Record a change. Pass the transaction's EntityManager when the change is inside one, so the
   * row is committed (or rolled back) together with the data; the caller then calls `drain()`.
   */
  async changed(tag: PublicDataTag, em?: EntityManager) {
    await (em ?? this.db).query(`INSERT INTO public_data_changes (tag) VALUES ($1)`, [tag]);
    if (!em) await this.drain();
  }

  /** Process pending changes. Overlapping calls are merged into one more pass. */
  drain(): Promise<void> {
    if (this.draining) {
      this.again = true;
      return this.draining;
    }
    this.draining = (async () => {
      try {
        do {
          this.again = false;
          await this.drainOnce();
        } while (this.again);
      } finally {
        this.draining = null;
      }
    })();
    return this.draining;
  }

  private async drainOnce() {
    const rows: { id: string; tag: PublicDataTag }[] = await this.db.query(
      `SELECT id, tag FROM public_data_changes WHERE processed_at IS NULL AND attempts < $1 ORDER BY id LIMIT 500`,
      [MAX_ATTEMPTS],
    );
    if (!rows.length) return;

    for (const tag of new Set(rows.map((r) => r.tag))) {
      const ids = rows.filter((r) => r.tag === tag).map((r) => r.id);
      this.cache.clear(`${tag}:`); // this API's copy: always, straight away
      const error = await this.revalidateFrontend(tag);
      if (error) {
        this.logger.warn(`Frontend cache for "${tag}" not cleared yet (will retry): ${error}`);
        await this.db.query(`UPDATE public_data_changes SET attempts = attempts + 1, last_error = $2 WHERE id = ANY($1::bigint[])`, [ids, error]);
      } else {
        await this.db.query(`UPDATE public_data_changes SET processed_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = ANY($1::bigint[])`, [ids]);
      }
    }
  }

  /** null = done (or nothing to tell); otherwise the error, and the row is retried later. */
  private async revalidateFrontend(tag: PublicDataTag): Promise<string | null> {
    const { url, secret } = this.config.get('frontendRevalidate', { infer: true });
    if (!url || !secret) return null;
    try {
      const res = await fetch(`${url}?tag=${tag}`, {
        method: 'POST',
        headers: { 'x-revalidate-secret': secret },
        signal: AbortSignal.timeout(5000),
      });
      return res.ok ? null : `HTTP ${res.status}`;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }
}
