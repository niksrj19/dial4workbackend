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

  /** Rebuilds all search rows of one worker inside a transaction. */
  async reindex(workerId: string): Promise<void> {
    try {
      const listed = await this.workers.evaluateListing(workerId);
      // Profile complete but no plan and no free leads left (payments on) → not shown to customers.
      if (!listed || !(await this.entitlements.hasAccess(workerId))) {
        await this.db.query(`DELETE FROM worker_search WHERE worker_id = $1`, [workerId]);
        return;
      }
      const profile = (await this.workers.findProfile(workerId))!;
      const user = await this.users.getById(workerId);
      const skillIds = await this.workers.skillIdsOf(workerId);
      const stats = await this.reviews.statsForWorker(workerId);
      const showPhoto = await this.agreements.hasConsent(workerId, 'show_photo');

      await this.db.transaction(async (em) => {
        await em.query(`DELETE FROM worker_search WHERE worker_id = $1`, [workerId]);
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
      });
    } catch (err) {
      this.logger.error(`reindex(${workerId}) failed: ${String(err)}`);
      throw err;
    }
  }
}
