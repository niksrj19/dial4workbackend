import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, MoreThan, Repository } from 'typeorm';
import { DomainEvents, LeadUpdated, ReviewChanged } from '../../common/events/domain-events';
import { AppError } from '../../common/errors/app-error';
import { AnalyticsService } from '../analytics/analytics.service';
import { AuditService } from '../audit/audit.service';
import { LeadsService } from '../leads/leads.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { CreateReviewDto } from './dto/reviews.dto';
import { Review, ReviewReport } from './entities/review.entities';
import { bayesianScore, simpleAverage } from './rating-score';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { EmailService } from '../notifications/channels/email.service';
import { newRatingEmail } from '../notifications/email-templates';

const DAY = 86_400_000;
export const REVIEW_RULES = { minAgeMs: DAY, maxAgeMs: 30 * DAY, perWorkerCooldownMs: 30 * DAY };

export interface WorkerRatingStats {
  avgRating: number;
  reviewCount: number;
  verifiedJobs: number;
  ratingScore: number;
}

@Injectable()
export class ReviewsService {
  constructor(
    @InjectRepository(Review) private readonly reviews: Repository<Review>,
    @InjectRepository(ReviewReport) private readonly reports: Repository<ReviewReport>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly leads: LeadsService,
    private readonly settings: SettingsService,
    private readonly analytics: AnalyticsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
    private readonly email: EmailService,
    config: ConfigService<AppConfig, true>,
  ) {
    this.appUrl = config.get('publicAppUrl', { infer: true }).replace(/\/$/, '');
  }

  private readonly appUrl: string;

  /** A rating is only accepted for a real contact: own lead, marked "hired", 24h–30 days old. */
  async create(customerId: string, leadId: string, dto: CreateReviewDto) {
    const lead = await this.leads.findById(leadId);
    if (!lead || lead.customerId !== customerId) throw AppError.notFound({ entity: 'lead' });
    if (lead.customerOutcome !== 'hired') throw new AppError('REVIEW_NEEDS_HIRE', HttpStatus.BAD_REQUEST);

    const age = Date.now() - lead.revealedAt.getTime();
    if (age < REVIEW_RULES.minAgeMs || age > REVIEW_RULES.maxAgeMs) throw new AppError('REVIEW_WINDOW', HttpStatus.BAD_REQUEST);
    if (await this.reviews.exist({ where: { leadId } })) throw new AppError('REVIEW_EXISTS', HttpStatus.CONFLICT);
    const recentForWorker = await this.reviews.exist({
      where: { customerId, workerId: lead.workerId, createdAt: MoreThan(new Date(Date.now() - REVIEW_RULES.perWorkerCooldownMs)) },
    });
    if (recentForWorker) throw new AppError('REVIEW_WORKER_RECENT', HttpStatus.CONFLICT);

    const verified = lead.workerConfirmed === true;
    let review: Review;
    try {
      review = await this.reviews.save(
        this.reviews.create({
          leadId,
          customerId,
          workerId: lead.workerId,
          stars: dto.stars,
          tags: dto.tags ?? [],
          comment: dto.comment?.trim() || null,
          isVerified: verified,
          weight: verified ? 1 : 0.6,
        }),
      );
    } catch (err) {
      // Two taps at once: the unique index on lead_id wins the race.
      if ((err as { code?: string }).code === '23505') throw new AppError('REVIEW_EXISTS', HttpStatus.CONFLICT);
      throw err;
    }

    await this.analytics.track({ eventName: 'review_submitted', userId: customerId, workerId: lead.workerId, skillId: lead.skillId, props: { stars: dto.stars, verified } });
    await this.notifications.notify({
      userId: lead.workerId,
      type: 'review_received',
      title: { en: `New ${dto.stars}★ rating`, hi: `नई ${dto.stars}★ रेटिंग` },
      data: { reviewId: review.id },
    });
    await this.emailWorkerAboutRating(lead.workerId, customerId, review);
    await this.emitChanged(lead.workerId, review.id);
    return review;
  }

  /** Emails the worker about a new rating when they have an email on their account. Never throws. */
  private async emailWorkerAboutRating(workerId: string, customerId: string, review: Review) {
    try {
      const rows: { id: string; name: string | null; email: string | null; lang: 'hi' | 'en' }[] = await this.db.query(
        `SELECT id, name, email, preferred_language AS lang FROM users WHERE id = ANY($1)`,
        [[workerId, customerId]],
      );
      const worker = rows.find((r) => r.id === workerId);
      const customer = rows.find((r) => r.id === customerId);
      if (!worker?.email) return;
      await this.email.send({
        to: worker.email,
        template: 'new_rating',
        ...newRatingEmail({ lang: worker.lang, workerName: worker.name, customerName: customer?.name ?? null, stars: review.stars, comment: review.comment, link: `${this.appUrl}/worker/reviews` }),
      });
    } catch {
      /* email is best-effort; the rating itself is already saved */
    }
  }

  /** When the worker confirms (or denies) the job after the review, update its verification. */
  @OnEvent(DomainEvents.LeadUpdated, { async: true, promisify: true })
  async onLeadUpdated(e: LeadUpdated) {
    const review = await this.reviews.findOne({ where: { leadId: e.leadId } });
    if (!review) return;
    const lead = await this.leads.findById(e.leadId);
    const verified = lead?.workerConfirmed === true && lead.customerOutcome === 'hired';
    if (verified !== review.isVerified) {
      review.isVerified = verified;
      review.weight = verified ? 1 : 0.6;
      await this.reviews.save(review);
      await this.emitChanged(review.workerId, review.id);
    }
  }

  async listForWorker(workerId: string, limit: number, offset: number, verifiedOnly = false) {
    const items = await this.db.query(
      `SELECT r.id, r.stars, r.tags, r.comment, r.is_verified AS "isVerified", r.created_at AS "createdAt",
              r.worker_reply AS "workerReply", r.worker_replied_at AS "workerRepliedAt",
              split_part(COALESCE(u.name, ''), ' ', 1) AS "customerFirstName"
       FROM reviews r JOIN users u ON u.id = r.customer_id
       WHERE r.worker_id = $1 AND r.status = 'published' AND ($2::boolean IS NOT TRUE OR r.is_verified)
       ORDER BY r.created_at DESC LIMIT $3 OFFSET $4`,
      [workerId, verifiedOnly, limit, offset],
    );
    const [breakdown] = await this.db.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE stars = 5)::int AS "s5", count(*) FILTER (WHERE stars = 4)::int AS "s4",
              count(*) FILTER (WHERE stars = 3)::int AS "s3", count(*) FILTER (WHERE stars = 2)::int AS "s2",
              count(*) FILTER (WHERE stars = 1)::int AS "s1", COALESCE(round(avg(stars), 2), 0)::float AS avg
       FROM reviews WHERE worker_id = $1 AND status = 'published'`,
      [workerId],
    );
    return { items, summary: breakdown, limit, offset };
  }

  async reply(workerId: string, reviewId: string, text: string) {
    const review = await this.reviews.findOne({ where: { id: reviewId, workerId } });
    if (!review) throw AppError.notFound({ entity: 'review' });
    if (review.workerReply) throw new AppError('REVIEW_REPLY_EXISTS', HttpStatus.CONFLICT);
    review.workerReply = text.trim();
    review.workerRepliedAt = new Date();
    return this.reviews.save(review);
  }

  async report(userId: string, reviewId: string, reason: string) {
    const review = await this.reviews.findOne({ where: { id: reviewId } });
    if (!review) throw AppError.notFound({ entity: 'review' });
    try {
      const report = await this.reports.save(this.reports.create({ reviewId, reportedBy: userId, reason: reason.trim() }));
      await this.analytics.track({ eventName: 'review_reported', userId, workerId: review.workerId, props: { reviewId } });
      return report;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new AppError('ALREADY_REPORTED', HttpStatus.CONFLICT);
      throw err;
    }
  }

  // ---- moderation

  async listReports(status: 'open' | 'kept' | 'hidden', limit: number, offset: number) {
    const [items, [{ total }]] = await Promise.all([
      this.db.query(
        `SELECT rr.id, rr.reason, rr.status, rr.created_at AS "createdAt", rr.reported_by AS "reportedBy",
                r.id AS "reviewId", r.stars, r.comment, r.worker_id AS "workerId", r.customer_id AS "customerId", r.status AS "reviewStatus"
         FROM review_reports rr JOIN reviews r ON r.id = rr.review_id
         WHERE rr.status = $1 ORDER BY rr.created_at ASC LIMIT $2 OFFSET $3`,
        [status, limit, offset],
      ),
      this.db.query(`SELECT count(*)::int AS total FROM review_reports WHERE status = $1`, [status]),
    ]);
    return { items, total, limit, offset };
  }

  async resolveReport(reportId: string, action: 'keep' | 'hide', adminId: string, ip?: string) {
    const report = await this.reports.findOne({ where: { id: reportId } });
    if (!report) throw AppError.notFound({ entity: 'report' });
    const review = await this.reviews.findOneOrFail({ where: { id: report.reviewId } });

    review.status = action === 'hide' ? 'hidden' : 'published';
    await this.reviews.save(review);
    // Resolve every open report on the same review in one go.
    await this.reports.update(
      { reviewId: review.id, status: 'open' },
      { status: action === 'hide' ? 'hidden' : 'kept', resolvedBy: adminId, resolvedAt: new Date() },
    );
    await this.audit.record({ adminId, action: `review.${action}`, targetType: 'review', targetId: review.id, meta: { reportId }, ip });
    await this.emitChanged(review.workerId, review.id);
    return { reviewId: review.id, status: review.status };
  }

  // ---- used by the search indexer

  async statsForWorker(workerId: string): Promise<WorkerRatingStats> {
    const published = await this.reviews.find({ where: { workerId, status: 'published' }, select: { stars: true, weight: true, createdAt: true } });
    const [mean, weight] = await Promise.all([this.settings.get('rating_prior_mean'), this.settings.get('rating_prior_weight')]);
    const [{ verified }] = await this.db.query(
      `SELECT count(*)::int AS verified FROM contact_leads WHERE worker_id = $1 AND worker_confirmed = true AND customer_outcome = 'hired'`,
      [workerId],
    );
    return {
      avgRating: simpleAverage(published),
      reviewCount: published.length,
      verifiedJobs: verified,
      ratingScore: bayesianScore(published, { mean, weight }),
    };
  }

  private async emitChanged(workerId: string, reviewId: string) {
    await this.events.emitAsync(DomainEvents.ReviewChanged, { workerId, reviewId } satisfies ReviewChanged);
  }
}
