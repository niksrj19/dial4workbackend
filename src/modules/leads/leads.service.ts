import { HttpStatus, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, MoreThan, Repository } from 'typeorm';
import { DomainEvents, LeadRevealed, LeadUpdated, WorkerChanged } from '../../common/events/domain-events';
import { AppError } from '../../common/errors/app-error';
import { AgreementsService } from '../agreements/agreements.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { JobsService } from '../jobs/jobs.service';
import { EmailService } from '../notifications/channels/email.service';
import { rateWorkerEmail } from '../notifications/email-templates';
import { NotificationsService } from '../notifications/notifications.service';
import { BillingNotifier } from '../payments/billing-notifier';
import { EntitlementsService } from '../payments/entitlements.service';
import { SettingsService } from '../settings/settings.service';
import { UsersService } from '../users/users.service';
import { WorkersService } from '../workers/workers.service';
import { AdminLeadsQueryDto } from './dto/leads.dto';
import { ContactLead, LeadOutcome } from './entities/contact-lead.entity';

export const LEAD_FOLLOWUP_JOB = 'lead-followup';
/** Same as the review rule: ratings open 24h after contact. */
const RATING_OPENS_AFTER_MS = 24 * 3600_000;
const SAME_LEAD_WINDOW_MS = 24 * 3600_000;

/** Warn the worker when this many free leads are left. */
const LOW_FREE_LEADS = 10;

@Injectable()
export class LeadsService implements OnModuleInit {
  constructor(
    @InjectRepository(ContactLead) private readonly leads: Repository<ContactLead>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly workers: WorkersService,
    private readonly users: UsersService,
    private readonly agreements: AgreementsService,
    private readonly entitlements: EntitlementsService,
    private readonly billing: BillingNotifier,
    private readonly settings: SettingsService,
    private readonly analytics: AnalyticsService,
    private readonly notifications: NotificationsService,
    private readonly email: EmailService,
    private readonly jobs: JobsService,
    private readonly events: EventEmitter2,
    config: ConfigService<AppConfig, true>,
  ) {
    this.appUrl = config.get('publicAppUrl', { infer: true }).replace(/\/$/, '');
  }

  private readonly appUrl: string;

  onModuleInit() {
    this.jobs.register(LEAD_FOLLOWUP_JOB, async (data) => this.sendFollowup(String(data.leadId)));
  }

  /**
   * "Show number". Every rule that protects workers and the platform is enforced here:
   * consent, listing, daily limit, credits — and repeated taps within 24h reuse one lead.
   */
  async reveal(customerId: string, workerId: string, skillId: number, areaId?: number) {
    if (customerId === workerId) throw new AppError('CANNOT_CONTACT_SELF', HttpStatus.BAD_REQUEST);
    // One-time WhatsApp verification before the first reveal — only while PHONE_VERIFICATION_ENABLED.
    if (this.users.phoneVerificationEnabled) {
      const customer = await this.users.findById(customerId);
      if (!customer?.phoneVerifiedAt) throw new AppError('PHONE_NOT_VERIFIED', HttpStatus.FORBIDDEN);
    }

    const profile = await this.workers.findProfile(workerId);
    const worker = await this.users.findById(workerId);
    const contactable =
      !!profile?.isListed &&
      profile.isAvailable &&
      worker?.status === 'active' &&
      !!worker.phone &&
      (await this.agreements.hasConsent(workerId, 'show_phone'));
    if (!contactable || !worker?.phone) throw new AppError('WORKER_NOT_CONTACTABLE', HttpStatus.CONFLICT);
    if (!(await this.workers.skillIdsOf(workerId)).includes(skillId)) throw new AppError('UNKNOWN_SKILL', HttpStatus.BAD_REQUEST);

    const recent = await this.leads.findOne({
      where: { customerId, workerId, revealedAt: MoreThan(new Date(Date.now() - SAME_LEAD_WINDOW_MS)) },
      order: { revealedAt: 'DESC' },
    });
    if (recent) return { leadId: recent.id, phone: worker.phone, workerName: worker.name, reused: true };

    const limit = await this.settings.get('reveal_daily_limit');
    if ((await this.countTodayForCustomer(customerId)) >= limit) throw new AppError('REVEAL_LIMIT', HttpStatus.TOO_MANY_REQUESTS);

    const { lead, credit } = await this.db.transaction(async (em) => {
      const credit = await this.entitlements.consumeLeadCredit(workerId, em);
      const saved = await em.getRepository(ContactLead).save(
        em.getRepository(ContactLead).create({ customerId, workerId, skillId, areaId: areaId ?? null, creditSource: credit.source }),
      );
      return { lead: saved, credit };
    });
    // Free leads running out: warn at 10 left; at 0 the worker leaves search until they pick a plan.
    if (credit.freeLeftAfter === LOW_FREE_LEADS) await this.billing.leadsLow(workerId, LOW_FREE_LEADS);
    if (credit.freeLeftAfter === 0) {
      await this.events.emitAsync(DomainEvents.WorkerChanged, { workerId, reason: 'billing' } satisfies WorkerChanged);
      await this.billing.leadsOver(workerId);
    }

    await this.analytics.track({
      eventName: 'number_revealed',
      userId: customerId,
      workerId,
      skillId,
      areaId: areaId ?? null,
      cityId: profile?.cityId ?? null,
      props: { leadId: lead.id },
    });
    await this.events.emitAsync(DomainEvents.LeadRevealed, { leadId: lead.id, customerId, workerId } satisfies LeadRevealed);
    const hours = await this.settings.get('lead_followup_hours');
    await this.jobs.send(LEAD_FOLLOWUP_JOB, { leadId: lead.id }, hours * 3600);

    return { leadId: lead.id, phone: worker.phone, workerName: worker.name, reused: false };
  }

  private async countTodayForCustomer(customerId: string): Promise<number> {
    const [{ count }] = await this.db.query(
      `SELECT count(*)::int AS count FROM contact_leads
       WHERE customer_id = $1 AND revealed_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`,
      [customerId],
    );
    return count;
  }

  /** "My contacts" for a customer. Worker phone is included — the customer already revealed it. */
  async customerLeads(customerId: string, limit: number, offset: number) {
    const items = await this.db.query(
      `SELECT l.id, l.worker_id AS "workerId", u.name AS "workerName", u.phone AS "workerPhone",
              l.skill_id AS "skillId", s.name_en AS "skillEn", s.name_hi AS "skillHi",
              l.revealed_at AS "revealedAt", l.customer_outcome AS outcome,
              r.id AS "reviewId", r.stars,
              (r.id IS NULL AND recent.id IS NOT NULL) AS "workerRatedRecently",
              (r.id IS NULL AND recent.id IS NULL AND l.customer_outcome = 'hired'
                 AND l.revealed_at < now() - interval '24 hours' AND l.revealed_at > now() - interval '30 days') AS "canReview"
       FROM contact_leads l
       JOIN users u ON u.id = l.worker_id
       JOIN skills s ON s.id = l.skill_id
       LEFT JOIN reviews r ON r.lead_id = l.id
       -- Same rule as ReviewsService.create: one rating per worker per customer every 30 days, whichever contact it came from.
       LEFT JOIN LATERAL (
         SELECT id FROM reviews rr
          WHERE rr.customer_id = l.customer_id AND rr.worker_id = l.worker_id AND rr.created_at > now() - interval '30 days'
          LIMIT 1
       ) recent ON true
       WHERE l.customer_id = $1
       ORDER BY l.revealed_at DESC LIMIT $2 OFFSET $3`,
      [customerId, limit, offset],
    );
    const total = await this.leads.count({ where: { customerId } });
    return { items, total, limit, offset };
  }

  async setOutcome(customerId: string, leadId: string, outcome: LeadOutcome) {
    const lead = await this.leads.findOne({ where: { id: leadId, customerId } });
    if (!lead) throw AppError.notFound({ entity: 'lead' });
    lead.customerOutcome = outcome;
    lead.outcomeAt = new Date();
    await this.leads.save(lead);
    await this.analytics.track({ eventName: 'lead_outcome', userId: customerId, workerId: lead.workerId, skillId: lead.skillId, areaId: lead.areaId, props: { outcome, leadId } });
    await this.events.emitAsync(DomainEvents.LeadUpdated, { leadId, workerId: lead.workerId } satisfies LeadUpdated);
    return lead;
  }

  /** The worker's lead list. Shows customer name and area — never the customer's phone. */
  async workerLeads(workerId: string, status: 'all' | 'pending' | 'done', limit: number, offset: number) {
    const filter =
      status === 'pending' ? 'AND l.worker_confirmed IS NULL' : status === 'done' ? 'AND l.worker_confirmed = true' : '';
    const items = await this.db.query(
      `SELECT l.id, u.name AS "customerName", l.skill_id AS "skillId", s.name_en AS "skillEn", s.name_hi AS "skillHi",
              a.name_en AS "areaEn", a.name_hi AS "areaHi", l.revealed_at AS "revealedAt",
              l.worker_confirmed AS "workerConfirmed"
       FROM contact_leads l
       JOIN users u ON u.id = l.customer_id
       JOIN skills s ON s.id = l.skill_id
       LEFT JOIN areas a ON a.id = l.area_id
       WHERE l.worker_id = $1 ${filter}
       ORDER BY l.revealed_at DESC LIMIT $2 OFFSET $3`,
      [workerId, limit, offset],
    );
    const [{ total }] = await this.db.query(
      `SELECT count(*)::int AS total FROM contact_leads l WHERE l.worker_id = $1 ${filter}`,
      [workerId],
    );
    return { items, total, limit, offset };
  }

  async confirm(workerId: string, leadId: string, didJob: boolean) {
    const lead = await this.leads.findOne({ where: { id: leadId, workerId } });
    if (!lead) throw AppError.notFound({ entity: 'lead' });
    lead.workerConfirmed = didJob;
    lead.workerConfirmedAt = new Date();
    await this.leads.save(lead);
    await this.analytics.track({ eventName: 'worker_confirmed', userId: workerId, workerId, skillId: lead.skillId, props: { didJob, leadId } });
    await this.events.emitAsync(DomainEvents.LeadUpdated, { leadId, workerId } satisfies LeadUpdated);
    return lead;
  }

  /** Used by the reviews module to check a lead before accepting a rating. */
  findById(leadId: string) {
    return this.leads.findOne({ where: { id: leadId } });
  }

  /**
   * Job (default 24h after a reveal): ask both sides how it went.
   *  - customer, no outcome yet  → "Did you hire X?" (in-app + email with a link to their contacts)
   *  - customer, marked hired, no rating yet → "Rate X" (in-app + email with a link to the rating page)
   *  - worker, not confirmed yet → "Did you do a job for Y?" (in-app)
   * Ratings open 24h after contact, so if the job runs earlier it waits until then.
   */
  async sendFollowup(leadId: string) {
    const lead = await this.leads.findOne({ where: { id: leadId } });
    if (!lead || lead.followupSentAt) return;
    const waitMs = RATING_OPENS_AFTER_MS - (Date.now() - lead.revealedAt.getTime());
    if (waitMs > 60_000) {
      await this.jobs.send(LEAD_FOLLOWUP_JOB, { leadId }, Math.ceil(waitMs / 1000));
      return;
    }
    const [customer, worker] = await Promise.all([this.users.findById(lead.customerId), this.users.findById(lead.workerId)]);
    const workerName = worker?.name ?? 'कारीगर';
    const [skill] = await this.db.query(`SELECT name_en AS "nameEn", name_hi AS "nameHi" FROM skills WHERE id = $1`, [lead.skillId]);
    const [{ reviewed }] = await this.db.query(`SELECT EXISTS (SELECT 1 FROM reviews WHERE lead_id = $1) AS reviewed`, [leadId]);

    const askOutcome = !lead.customerOutcome;
    const askRating = lead.customerOutcome === 'hired' && !reviewed;
    if (askOutcome || askRating) {
      await this.notifications.notify({
        userId: lead.customerId,
        type: askOutcome ? 'lead_followup_customer' : 'rate_reminder',
        title: askOutcome
          ? { en: `Did you hire ${workerName}?`, hi: `क्या आपने ${workerName} से काम करवाया?` }
          : { en: `Rate ${workerName}`, hi: `${workerName} को रेटिंग दें` },
        body: { en: 'Tell us how it went and rate the work.', hi: 'बताइए काम कैसा रहा और रेटिंग दीजिए।' },
        data: { leadId },
      });
      if (customer?.email) {
        const link = askRating ? `${this.appUrl}/contacts/${leadId}/rate` : `${this.appUrl}/contacts`;
        await this.email.send({
          to: customer.email,
          template: askRating ? 'rate_worker' : 'lead_followup',
          ...rateWorkerEmail({ lang: customer.preferredLanguage, customerName: customer.name, workerName, skillEn: skill?.nameEn, skillHi: skill?.nameHi, link }),
        });
      }
    }
    if (lead.workerConfirmed === null) {
      await this.notifications.notify({
        userId: lead.workerId,
        type: 'lead_followup_worker',
        title: { en: `Did you do a job for ${customer?.name ?? 'a customer'}?`, hi: `क्या आपने ${customer?.name ?? 'ग्राहक'} का काम किया?` },
        data: { leadId },
      });
    }
    lead.followupSentAt = new Date();
    await this.leads.save(lead);
  }

  /** Lead explorer for ops: who revealed whose number. */
  async adminExplore(q: AdminLeadsQueryDto) {
    const params: unknown[] = [];
    const where: string[] = [];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (q.customerId) add('l.customer_id = ?', q.customerId);
    if (q.workerId) add('l.worker_id = ?', q.workerId);
    if (q.cityId) add('wp.city_id = ?', q.cityId);
    if (q.from) add(`l.revealed_at >= ?::date`, q.from);
    if (q.to) add(`l.revealed_at < ?::date + 1`, q.to);
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    params.push(q.limit, q.offset);

    const items = await this.db.query(
      `SELECT l.id, l.revealed_at AS "revealedAt", l.customer_id AS "customerId", c.name AS "customerName",
              l.worker_id AS "workerId", w.name AS "workerName", l.skill_id AS "skillId",
              l.customer_outcome AS outcome, l.worker_confirmed AS "workerConfirmed",
              r.stars, r.status AS "reviewStatus"
       FROM contact_leads l
       JOIN users c ON c.id = l.customer_id
       JOIN users w ON w.id = l.worker_id
       JOIN worker_profiles wp ON wp.user_id = l.worker_id
       LEFT JOIN reviews r ON r.lead_id = l.id
       ${whereSql}
       ORDER BY l.revealed_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return { items, limit: q.limit, offset: q.offset };
  }
}
