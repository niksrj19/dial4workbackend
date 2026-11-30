import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { DomainEvents, LeadUpdated, ReviewChanged, WorkerChanged } from '../../common/events/domain-events';
import { AgreementsService } from '../agreements/agreements.service';
import { EntitlementsService } from '../payments/entitlements.service';
import { CatalogService } from '../catalog/catalog.service';
import { ReviewsService } from '../reviews/reviews.service';
import { UsersService } from '../users/users.service';
import { WorkerProfile } from '../workers/entities/worker.entities';
import { WorkersService } from '../workers/workers.service';

/**
 * Keeps `worker_search` (the flat, fast search table) in sync. It listens to domain events,
 * so the modules that change data never need to know the search table exists.
 */
@Injectable()
export class SearchIndexer {
  private readonly logger = new Logger(SearchIndexer.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly workers: WorkersService,
    private readonly reviews: ReviewsService,
    private readonly users: UsersService,
    private readonly agreements: AgreementsService,
    private readonly catalog: CatalogService,
    private readonly entitlements: EntitlementsService,
  ) {}

  @OnEvent(DomainEvents.WorkerChanged, { async: true, promisify: true })
  onWorkerChanged(e: WorkerChanged) {
    return this.reindex(e.workerId);
  }

  @OnEvent(DomainEvents.ReviewChanged, { async: true, promisify: true })
  onReviewChanged(e: ReviewChanged) {
    return this.reindex(e.workerId);
  }

  @OnEvent(DomainEvents.LeadUpdated, { async: true, promisify: true })
  onLeadUpdated(e: LeadUpdated) {
    return this.reindex(e.workerId);
  }

  /** Re-checks running for each worker: they are run one after another, never side by side. */
  private readonly running = new Map<string, Promise<void>>();

  /**
   * Re-checks one worker's listing and rebuilds their search rows. Calls for the same worker are
   * queued, so two changes arriving together can't interleave (one deciding "not ready" from old
   * data after the other decided "ready"). is_listed and the search rows are written in the same
   * transaction, so they always agree.
   */
  reindex(workerId: string): Promise<void> {
    const previous = this.running.get(workerId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(() => this.reindexNow(workerId));
    this.running.set(workerId, next);
    const cleanup = () => {
      if (this.running.get(workerId) === next) this.running.delete(workerId);
    };
    next.then(cleanup, cleanup);
    return next;
  }

  private async reindexNow(workerId: string): Promise<void> {
    try {
      // Decide from fresh data, read after any earlier re-check for this worker has finished.
      const ready = await this.workers.isReadyToList(workerId);
      if (ready === null) return; // no worker profile
      // Profile complete but no plan and no free leads left (payments on) → listed, but not shown to customers.
      const inSearch = ready && (await this.entitlements.hasAccess(workerId));
      const skillIds = inSearch ? await this.workers.skillIdsOf(workerId) : [];
      const user = inSearch ? await this.users.getById(workerId) : null;
      const stats = inSearch ? await this.reviews.statsForWorker(workerId) : null;
      const showPhoto = inSearch ? await this.agreements.hasConsent(workerId, 'show_photo') : false;

      const firstTime = await this.db.transaction(async (em) => {
        // Also serialises across API processes, if there is ever more than one.
        await em.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`reindex:${workerId}`]);
        const first = await this.workers.applyListing(workerId, ready, em);
        await em.query(`DELETE FROM worker_search WHERE worker_id = $1`, [workerId]);
        if (!inSearch || !user || !stats) return first;
        const profile = await em.getRepository(WorkerProfile).findOneOrFail({ where: { userId: workerId } });
        for (const skillId of skillIds) {
          const skill = this.catalog.getSkill(skillId);
          if (!skill) continue;
          await em.query(
            `INSERT INTO worker_search (worker_id, skill_id, category_id, state_id, city_id, area_id, location, name, photo_url,
               experience_band, avg_rating, review_count, verified_jobs, rating_score, is_available, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, ST_GeomFromGeoJSON($7)::geography, $8, $9, $10, $11, $12, $13, $14, $15, now())`,
            [
              workerId, skillId, skill.categoryId, profile.stateId, profile.cityId, profile.areaId,
              profile.location ? JSON.stringify(profile.location) : null, user.name, showPhoto ? user.photoUrl : null,
              profile.experienceBand, stats.avgRating, stats.reviewCount, stats.verifiedJobs, stats.ratingScore, profile.isAvailable,
            ],
          );
        }
        return first;
      });
      if (firstTime) await this.workers.afterFirstListed(workerId);
    } catch (err) {
      this.logger.error(`reindex(${workerId}) failed: ${String(err)}`);
      throw err;
    }
  }
}
