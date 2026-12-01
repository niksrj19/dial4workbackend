import { HttpStatus, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Role } from '../../common/auth/role.enum';
import { AppError } from '../../common/errors/app-error';
import { DomainEvents, SettingChanged, WorkerChanged } from '../../common/events/domain-events';
import { AnalyticsService } from '../analytics/analytics.service';
import { AuditService } from '../audit/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { SettingsService } from '../settings/settings.service';
import { UsersService } from '../users/users.service';
import { BillingNotifier } from './billing-notifier';
import { AdminPaymentsQueryDto, CreatePlanDto, UpdatePlanDto, VerifyPaymentDto } from './dto/payments.dto';
import { EntitlementsService } from './entitlements.service';
import { LedgerEntry, Payment, PaymentEvent, PaymentStatus, Plan, Subscription } from './entities/payment.entities';
import { GatewayUnavailable, RazorpayGateway, RazorpayPayment } from './razorpay.gateway';

/** Confirmation checks with Razorpay when neither Checkout nor the webhook told us: minutes after the order. */
export const CHECK_AFTER_MINUTES = [2, 5, 15] as const;
export const MAX_CHECKS = CHECK_AFTER_MINUTES.length;
/** Tapping "Pay" again within this window reopens the same order instead of creating a second one. */
const REUSE_ORDER_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
const RECONCILE_JOB = 'payments.reconcile';
const PLANS_JOB = 'payments.plans-daily';

type Source = 'checkout' | 'webhook' | 'job' | 'admin' | 'system';

interface RazorpayWebhook {
  event: string;
  payload?: {
    payment?: { entity?: RazorpayPayment };
    refund?: { entity?: { id: string; payment_id: string; amount: number; status: string } };
  };
}

/**
 * Worker plans paid through Razorpay Standard Checkout.
 *
 * A payment is confirmed by whichever of these arrives first — and only once:
 *  1. Checkout success → POST /payments/verify (signature checked with the key secret);
 *  2. Razorpay's webhook (signature checked with the webhook secret);
 *  3. the confirmation job, asking Razorpay at most 3 times (2, 5, 15 min).
 * Activation happens in one transaction with the payment row locked, so two of these arriving
 * together still activate the plan once. Refunds are admin-only.
 */
@Injectable()
export class PaymentsService implements OnModuleInit {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @InjectRepository(Plan) private readonly plans: Repository<Plan>,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly settings: SettingsService,
    private readonly entitlements: EntitlementsService,
    private readonly gateway: RazorpayGateway,
    private readonly notifier: BillingNotifier,
    private readonly users: UsersService,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly events: EventEmitter2,
  ) {}

  onModuleInit() {
    this.jobs.register(RECONCILE_JOB, async () => {
      await this.reconcileDue();
    });
    this.jobs.scheduleCron(RECONCILE_JOB, '* * * * *');
    this.jobs.register(PLANS_JOB, async () => {
      await this.expireAndRemind();
    });
    this.jobs.scheduleCron(PLANS_JOB, '0 * * * *');
  }

  private async assertEnabled() {
    if (!(await this.settings.get('payments_enabled'))) throw new AppError('PAYMENTS_DISABLED', HttpStatus.FORBIDDEN);
    if (!this.gateway.isConfigured()) throw new AppError('PAYMENT_KEYS_MISSING', HttpStatus.SERVICE_UNAVAILABLE);
  }

  private event(em: EntityManager | DataSource, paymentId: string, type: string, source: Source, detail?: Record<string, unknown>) {
    return em.getRepository(PaymentEvent).insert({ paymentId, type, source, detail: (detail ?? null) as never });
  }

  private workerChanged(workerId: string) {
    return this.events.emitAsync(DomainEvents.WorkerChanged, { workerId, reason: 'billing' } satisfies WorkerChanged);
  }

  // ================================================================== worker

  async listActivePlans() {
    await this.assertEnabled();
    return this.plans.find({ where: { isActive: true }, order: { pricePaise: 'ASC' } });
  }

  /** What the worker's plan page shows. Works with payments off too (then everything is free). */
  async billing(workerId: string) {
    const [status, plans] = await Promise.all([
      this.entitlements.status(workerId),
      this.plans.find({ where: { isActive: true }, order: { pricePaise: 'ASC' } }),
    ]);
    return { ...status, plans: status.paymentsEnabled ? plans : [] };
  }

  async myPayments(workerId: string) {
    return this.db.query(
      `SELECT p.id, p.status, p.amount_paise AS "amountPaise", p.currency, p.created_at AS "createdAt", p.paid_at AS "paidAt",
              p.refunded_at AS "refundedAt", pl.code AS "planCode", pl.name_en AS "planEn", pl.name_hi AS "planHi",
              s.starts_at AS "startsAt", s.ends_at AS "endsAt"
       FROM payments p LEFT JOIN plans pl ON pl.id = p.plan_id LEFT JOIN subscriptions s ON s.id = p.subscription_id
       WHERE p.worker_id = $1 AND p.status <> 'expired'
       ORDER BY p.created_at DESC LIMIT 50`,
      [workerId],
    );
  }

  /**
   * Creates (or reopens) the Razorpay order for a plan. Price and worker come from the server
   * and the login token — never from the request. A lock per worker means two quick taps on
   * "Pay" produce one order.
   */
  async createOrder(workerId: string, planId: number) {
    await this.assertEnabled();
    const plan = await this.plans.findOne({ where: { id: planId, isActive: true } });
    if (!plan) throw AppError.notFound({ entity: 'plan' });

    const result = await this.db.transaction(async (em) => {
      await em.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`order:${workerId}`]);
      const open = await em.getRepository(Payment).findOne({
        where: { workerId, planId, status: 'created' },
        order: { createdAt: 'DESC' },
      });
      if (open && Date.now() - open.createdAt.getTime() < REUSE_ORDER_MS && open.amountPaise === plan.pricePaise) {
        return { payment: open, reused: true };
      }
      const sub = await em.getRepository(Subscription).save(em.getRepository(Subscription).create({ workerId, planId, status: 'pending' }));
      const order = await this.gateway
        .createOrder(plan.pricePaise, `sub_${sub.id.replace(/-/g, '').slice(0, 30)}`, { subscriptionId: sub.id, workerId, plan: plan.code })
        .catch((err: unknown) => {
          // Nothing was charged yet: the transaction rolls back and the worker simply tries again.
          if (err instanceof GatewayUnavailable) throw new AppError('PAYMENT_GATEWAY_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE);
          throw err;
        });
      const payment = await em.getRepository(Payment).save(
        em.getRepository(Payment).create({
          subscriptionId: sub.id,
          workerId,
          planId,
          razorpayOrderId: order.id,
          amountPaise: plan.pricePaise,
          currency: 'INR',
          nextCheckAt: new Date(Date.now() + CHECK_AFTER_MINUTES[0] * 60_000),
        }),
      );
      await this.event(em, payment.id, 'order_created', 'checkout', { plan: plan.code, amountPaise: plan.pricePaise });
      return { payment, reused: false };
    });

    const user = await this.users.findById(workerId);
    return {
      orderId: result.payment.razorpayOrderId,
      amountPaise: result.payment.amountPaise,
      currency: 'INR' as const,
      keyId: this.gateway.publicKeyId(),
      reused: result.reused,
      plan: { id: plan.id, code: plan.code, nameEn: plan.nameEn, nameHi: plan.nameHi, durationDays: plan.durationDays },
      prefill: { name: user?.name ?? undefined, email: user?.email ?? undefined, contact: user?.phone ?? undefined },
    };
  }

  /**
   * Checkout success. Only the worker who owns the order may confirm it; the signature must be
   * HMAC-SHA256(order_id|payment_id) with our key secret, or nothing is marked paid.
   */
  async verify(workerId: string, dto: VerifyPaymentDto) {
    const payment = await this.payments.findOne({ where: { razorpayOrderId: dto.razorpay_order_id } });
    // Someone else's order looks exactly like an unknown one.
    if (!payment || payment.workerId !== workerId) throw AppError.notFound({ entity: 'payment' });
    if (!this.gateway.verifyPaymentSignature(dto.razorpay_order_id, dto.razorpay_payment_id, dto.razorpay_signature)) {
      await this.event(this.db, payment.id, 'signature_invalid', 'checkout', { razorpayPaymentId: dto.razorpay_payment_id });
      throw new AppError('PAYMENT_SIGNATURE_INVALID', HttpStatus.BAD_REQUEST);
    }
    await this.event(this.db, payment.id, 'checkout_verified', 'checkout', { razorpayPaymentId: dto.razorpay_payment_id });
    const outcome = await this.confirmPaid(payment.id, dto.razorpay_payment_id, null, 'checkout');
    return { status: outcome === 'activated' || outcome === 'already' ? 'paid' : 'processing', billing: await this.billing(workerId) };
  }

  // ================================================================== confirming a payment

  /**
   * The one place a payment becomes paid and its plan starts. Idempotent: whoever comes second
   * finds it already paid and does nothing. A new plan starts when the last paid day ends
   * (plans stack), or now if nothing is running.
   */
  private async confirmPaid(paymentId: string, razorpayPaymentId: string, amountPaise: number | null, source: Source): Promise<'activated' | 'already' | 'mismatch' | 'error'> {
    let activated: { workerId: string; until: Date; plan: Plan; amountPaise: number } | null = null;
    let outcome: 'activated' | 'already' | 'mismatch' | 'error';
    try {
      outcome = await this.db.transaction(async (em) => {
        const p = await em.getRepository(Payment).findOne({ where: { id: paymentId }, lock: { mode: 'pessimistic_write' } });
        if (!p) return 'error';
        if (p.status === 'paid' || p.status === 'refund_pending' || p.status === 'refunded') {
          await this.event(em, p.id, 'duplicate_confirmation', source, { razorpayPaymentId });
          return 'already';
        }
        if (amountPaise !== null && amountPaise !== p.amountPaise) {
          p.status = 'review';
          p.lastError = `Amount mismatch: Razorpay ${amountPaise}, expected ${p.amountPaise}`;
          p.razorpayPaymentId = razorpayPaymentId;
          p.nextCheckAt = null;
          await em.save(p);
          await this.event(em, p.id, 'amount_mismatch', source, { amountPaise, expected: p.amountPaise });
          return 'mismatch';
        }

        const sub = await em.getRepository(Subscription).findOneOrFail({ where: { id: p.subscriptionId } });
        const plan = await em.getRepository(Plan).findOneOrFail({ where: { id: sub.planId } });
        // Stack on top of what's already paid for. The worker's subscriptions are locked so two
        // plans confirmed at the same moment can't both start "now".
        const [{ until }] = await em.query(
          `SELECT max(ends_at) AS until FROM (
             SELECT ends_at FROM subscriptions WHERE worker_id = $1 AND status = 'active' AND ends_at > now() FOR UPDATE
           ) t`,
          [p.workerId],
        );
        const startsAt = until ? new Date(until) : new Date();
        sub.status = 'active';
        sub.startsAt = startsAt;
        sub.endsAt = new Date(startsAt.getTime() + plan.durationDays * DAY_MS);
        sub.creditsLeft = plan.leadCredits;
        await em.save(sub);

        p.status = 'paid';
        p.razorpayPaymentId = razorpayPaymentId;
        p.paidAt = new Date();
        p.nextCheckAt = null;
        p.lastError = null;
        await em.save(p);
        await em.getRepository(LedgerEntry).insert([
          { paymentId: p.id, account: 'razorpay_clearing', direction: 'debit', amountPaise: p.amountPaise },
          { paymentId: p.id, account: 'plan_revenue', direction: 'credit', amountPaise: p.amountPaise },
        ]);
        await this.event(em, p.id, 'paid', source, { razorpayPaymentId, startsAt: sub.startsAt, endsAt: sub.endsAt });
        activated = { workerId: p.workerId, until: sub.endsAt, plan, amountPaise: p.amountPaise };
        return 'activated';
      });
    } catch (err) {
      // Money may have been taken: keep the payment open so the job (or an admin) finishes it.
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Activation failed for payment ${paymentId}: ${message}`);
      await this.payments.update({ id: paymentId }, { lastError: `Activation failed: ${message}`.slice(0, 500), razorpayPaymentId });
      await this.event(this.db, paymentId, 'activation_error', source, { message: message.slice(0, 300) }).catch(() => undefined);
      return 'error';
    }

    if (outcome === 'activated' && activated) {
      const a = activated as { workerId: string; until: Date; plan: Plan; amountPaise: number };
      await this.workerChanged(a.workerId);
      await this.notifier.planActive(a.workerId, a.until);
      await this.analytics.track({ eventName: 'plan_purchased', userId: a.workerId, workerId: a.workerId, props: { planCode: a.plan.code, amountPaise: a.amountPaise, source } });
    }
    return outcome;
  }

  // ================================================================== webhook

  /** Razorpay → us. Signature-checked with the webhook secret; every event is safe to receive twice. */
  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined) {
    if (!rawBody || !signature || !this.gateway.verifyWebhookSignature(rawBody, signature)) {
      throw new AppError('WEBHOOK_SIGNATURE_INVALID', HttpStatus.UNAUTHORIZED);
    }
    const event = JSON.parse(rawBody.toString('utf8')) as RazorpayWebhook;
    const pay = event.payload?.payment?.entity;
    const refund = event.payload?.refund?.entity;

    if ((event.event === 'payment.captured' || event.event === 'order.paid') && pay?.order_id) {
      const payment = await this.payments.findOne({ where: { razorpayOrderId: pay.order_id } });
      if (!payment) return { handled: false };
      await this.event(this.db, payment.id, 'webhook', 'webhook', { event: event.event, razorpayPaymentId: pay.id });
      await this.confirmPaid(payment.id, pay.id, pay.amount, 'webhook');
      return { handled: true };
    }
    if (event.event === 'payment.failed' && pay?.order_id) {
      const payment = await this.payments.findOne({ where: { razorpayOrderId: pay.order_id } });
      if (!payment) return { handled: false };
      await this.event(this.db, payment.id, 'webhook', 'webhook', { event: event.event, razorpayPaymentId: pay.id, error: pay.error_description ?? null });
      // The worker may still retry inside the same Checkout; a later success still activates.
      await this.payments.update({ id: payment.id, status: 'created' }, { status: 'failed', lastError: pay.error_description ?? 'Payment failed' });
      return { handled: true };
    }
    if ((event.event === 'refund.processed' || event.event === 'refund.failed') && refund?.payment_id) {
      const payment = await this.payments.findOne({ where: { razorpayPaymentId: refund.payment_id } });
      if (!payment) return { handled: false };
      await this.event(this.db, payment.id, 'webhook', 'webhook', { event: event.event, refundId: refund.id });
      if (event.event === 'refund.processed') await this.markRefunded(payment.id, refund.id, 'webhook');
      return { handled: true };
    }
    return { handled: false };
  }

  // ================================================================== confirmation job

  /** Every minute: payments nobody confirmed yet, and refunds waiting for Razorpay. */
  async reconcileDue(): Promise<number> {
    const due: { id: string }[] = await this.db.query(
      `SELECT id FROM payments
       WHERE status IN ('created', 'refund_pending') AND next_check_at IS NOT NULL AND next_check_at <= now()
       ORDER BY next_check_at LIMIT 50`,
    );
    for (const { id } of due) await this.checkOne(id, 'job');
    return due.length;
  }

  /**
   * One check with Razorpay. At most 3 per payment: after the third, an unclear payment goes to
   * "review" for an admin, and an order nobody paid becomes "expired".
   */
  async checkOne(paymentId: string, source: Source): Promise<PaymentStatus> {
    const p = await this.payments.findOne({ where: { id: paymentId } });
    if (!p) throw AppError.notFound({ entity: 'payment' });
    if (p.status === 'refund_pending') return this.checkRefund(p, source);
    if (p.status !== 'created' && p.status !== 'review' && p.status !== 'failed') return p.status;

    const attempt = p.checkAttempts + 1;
    const last = attempt >= MAX_CHECKS;
    const schedule = (status: PaymentStatus, extra: { lastError?: string; razorpayPaymentId?: string; nextCheckAt?: null } = {}) =>
      this.payments.update(
        { id: p.id },
        {
          status,
          checkAttempts: attempt,
          nextCheckAt: status === 'created' && !last ? new Date(p.createdAt.getTime() + CHECK_AFTER_MINUTES[attempt] * 60_000) : null,
          ...extra,
        },
      );

    let attempts: RazorpayPayment[];
    try {
      attempts = await this.gateway.orderPayments(p.razorpayOrderId);
    } catch (err) {
      const message = err instanceof GatewayUnavailable || err instanceof AppError ? err.message : String(err);
      await this.event(this.db, p.id, 'check_failed', source, { attempt, message });
      await schedule(last ? 'review' : 'created', { lastError: `Razorpay not reachable: ${message}`.slice(0, 500) });
      if (last) await this.event(this.db, p.id, 'review', source, { why: 'Razorpay did not answer 3 times' });
      return last ? 'review' : 'created';
    }

    const captured = attempts.find((a) => a.status === 'captured');
    const authorized = attempts.find((a) => a.status === 'authorized');
    await this.event(this.db, p.id, 'check', source, { attempt, found: attempts.map((a) => `${a.id}:${a.status}`) });

    if (captured) {
      const outcome = await this.confirmPaid(p.id, captured.id, captured.amount, source);
      if (outcome === 'activated' || outcome === 'already') {
        await this.payments.update({ id: p.id }, { checkAttempts: attempt });
        return 'paid';
      }
      if (outcome === 'mismatch') return 'review';
      // Money taken but the plan could not start: retry, then hand to an admin.
      await schedule(last ? 'review' : 'created');
      if (last) await this.event(this.db, p.id, 'review', source, { why: 'Paid at Razorpay but the plan could not be activated' });
      return last ? 'review' : 'created';
    }
    if (authorized) {
      // Money is held but not captured yet (Razorpay captures automatically, or refunds it in ~5 days).
      await schedule(last ? 'review' : 'created', { razorpayPaymentId: authorized.id, lastError: 'Authorized, waiting for capture' });
      if (last) await this.event(this.db, p.id, 'review', source, { why: 'Money authorized but not captured' });
      return last ? 'review' : 'created';
    }
    if (attempts.length > 0 && attempts.every((a) => a.status === 'failed')) {
      await schedule('failed', { nextCheckAt: null, lastError: attempts[attempts.length - 1].error_description ?? 'Payment failed' });
      await this.event(this.db, p.id, 'failed', source, {});
      await this.cancelPendingSubscription(p.subscriptionId);
      return 'failed';
    }
    // Nobody has paid yet.
    if (last) {
      await schedule('expired', { nextCheckAt: null });
      await this.event(this.db, p.id, 'expired', source, { why: 'No payment after 3 checks' });
      await this.cancelPendingSubscription(p.subscriptionId);
      return 'expired';
    }
    await schedule('created');
    return 'created';
  }

  private cancelPendingSubscription(subscriptionId: string) {
    return this.db.query(`UPDATE subscriptions SET status = 'cancelled' WHERE id = $1 AND status = 'pending'`, [subscriptionId]);
  }

  // ================================================================== plans: expiry and reminders

  /** Hourly: end finished plans (the worker may become hidden) and remind 3 days before the last paid day. */
  async expireAndRemind() {
    const ended = returnedRows<{ worker_id: string }>(await this.db.query(
      `UPDATE subscriptions SET status = 'expired' WHERE status = 'active' AND ends_at <= now() RETURNING worker_id`,
    ));
    for (const workerId of new Set(ended.map((r) => r.worker_id))) await this.workerChanged(workerId);

    const due: { id: string; worker_id: string; ends_at: Date }[] = await this.db.query(
      `SELECT DISTINCT ON (worker_id) id, worker_id, ends_at FROM subscriptions
       WHERE status = 'active' AND ends_at > now()
       ORDER BY worker_id, ends_at DESC`,
    );
    for (const s of due) {
      const msLeft = new Date(s.ends_at).getTime() - Date.now();
      if (msLeft > 3 * DAY_MS) continue;
      const [row] = returnedRows(await this.db.query(`UPDATE subscriptions SET reminded_at = now() WHERE id = $1 AND reminded_at IS NULL RETURNING id`, [s.id]));
      if (row) await this.notifier.planEndingSoon(s.worker_id, new Date(s.ends_at));
    }
    return { ended: ended.length };
  }

  // ================================================================== referral bonus

  /**
   * A referred worker went live for the first time: the worker who invited them gets
   * `referral_bonus_leads` extra free leads (admin setting). Once per referral.
   */
  @OnEvent(DomainEvents.WorkerListed, { async: true, promisify: true })
  async onWorkerListed(e: { workerId: string }) {
    const [ref] = await this.db.query(`SELECT id, referrer_user_id AS "referrerId" FROM referrals WHERE referred_user_id = $1 AND referrer_user_id IS NOT NULL`, [e.workerId]);
    if (!ref || ref.referrerId === e.workerId) return;
    const referrer = await this.users.findById(ref.referrerId);
    if (!referrer || !referrer.roles.includes(Role.Worker)) return;
    const leads = await this.settings.get('referral_bonus_leads');
    if (leads <= 0) return;
    const [row] = await this.db.query(
      `INSERT INTO lead_bonuses (worker_id, referral_id, leads, reason) VALUES ($1, $2, $3, 'referral')
       ON CONFLICT (referral_id) DO NOTHING RETURNING id`,
      [referrer.id, ref.id, leads],
    );
    if (!row) return;
    await this.analytics.track({ eventName: 'referral_bonus_granted', userId: referrer.id, workerId: referrer.id, props: { leads, referredWorkerId: e.workerId } });
    await this.workerChanged(referrer.id); // may bring a hidden worker back
    await this.notifier.bonusAdded(referrer.id, leads);
  }

  /** Payments switched on/off or the free allowance changed: re-check who is visible. */
  @OnEvent(DomainEvents.SettingChanged, { async: true, promisify: true })
  async onSettingChanged(e: SettingChanged) {
    if (!['payments_enabled', 'free_leads_total'].includes(e.key)) return;
    const rows: { user_id: string }[] = await this.db.query(`SELECT user_id FROM worker_profiles WHERE is_listed`);
    for (const r of rows) await this.workerChanged(r.user_id);
  }

  // ================================================================== admin

  allPlans() {
    return this.plans.find({ order: { pricePaise: 'ASC' } });
  }

  async createPlan(dto: CreatePlanDto, adminId: string) {
    const plan = await this.plans.save(this.plans.create({ ...dto, leadCredits: dto.leadCredits ?? null })).catch((e) => AppError.fromUniqueViolation(e));
    await this.audit.record({ adminId, action: 'plan.create', targetType: 'plan', targetId: String(plan.id), meta: { ...dto } });
    return plan;
  }

  /** Price changes apply to new orders only; plans already bought keep what was paid. */
  async updatePlan(id: number, dto: UpdatePlanDto, adminId: string) {
    const plan = await this.plans.findOne({ where: { id } });
    if (!plan) throw AppError.notFound({ entity: 'plan' });
    Object.assign(plan, dto);
    await this.plans.save(plan);
    await this.audit.record({ adminId, action: 'plan.update', targetType: 'plan', targetId: String(id), meta: { ...dto } });
    return plan;
  }

  async adminList(q: AdminPaymentsQueryDto) {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (q.status) add('p.status = ?', q.status);
    if (q.q) {
      params.push(`%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      const n = `$${params.length}`;
      where.push(`(u.name ILIKE ${n} OR u.phone ILIKE ${n} OR u.email ILIKE ${n} OR p.razorpay_order_id ILIKE ${n} OR p.razorpay_payment_id ILIKE ${n})`);
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [items, [{ total }], summary] = await Promise.all([
      this.db.query(
        `SELECT p.id, p.status, p.amount_paise AS "amountPaise", p.currency, p.created_at AS "createdAt", p.paid_at AS "paidAt",
                p.razorpay_order_id AS "orderId", p.razorpay_payment_id AS "razorpayPaymentId", p.check_attempts AS "checkAttempts",
                p.last_error AS "lastError", p.refunded_at AS "refundedAt",
                u.id AS "workerId", u.name AS "workerName", u.phone AS "workerPhone", pl.code AS "planCode", pl.name_en AS "planEn"
         FROM payments p JOIN users u ON u.id = p.worker_id LEFT JOIN plans pl ON pl.id = p.plan_id
         ${w} ORDER BY (p.status = 'review') DESC, p.created_at DESC LIMIT ${q.limit} OFFSET ${q.offset}`,
        params,
      ),
      this.db.query(`SELECT count(*)::int AS total FROM payments p JOIN users u ON u.id = p.worker_id ${w}`, params),
      this.summary(),
    ]);
    return { items, total, limit: q.limit, offset: q.offset, summary };
  }

  private async summary() {
    const rows: { status: string; count: number; amount: number }[] = await this.db.query(
      `SELECT status, count(*)::int AS count, COALESCE(sum(amount_paise), 0)::int AS amount FROM payments GROUP BY status`,
    );
    const by = Object.fromEntries(rows.map((r) => [r.status, { count: r.count, amountPaise: r.amount }]));
    const get = (s: string) => by[s] ?? { count: 0, amountPaise: 0 };
    return {
      collectedPaise: get('paid').amountPaise + get('refund_pending').amountPaise,
      refundedPaise: get('refunded').amountPaise,
      counts: Object.fromEntries(['created', 'paid', 'failed', 'expired', 'review', 'refund_pending', 'refunded'].map((s) => [s, get(s).count])),
      mode: this.gateway.isConfigured() ? this.gateway.mode() : null,
    };
  }

  async adminDetail(id: string) {
    const [payment] = await this.db.query(
      `SELECT p.*, u.name AS worker_name, u.phone AS worker_phone, u.email AS worker_email, pl.code AS plan_code, pl.name_en AS plan_en,
              s.status AS subscription_status, s.starts_at, s.ends_at
       FROM payments p JOIN users u ON u.id = p.worker_id LEFT JOIN plans pl ON pl.id = p.plan_id LEFT JOIN subscriptions s ON s.id = p.subscription_id
       WHERE p.id = $1`,
      [id],
    );
    if (!payment) throw AppError.notFound({ entity: 'payment' });
    const events = await this.db.query(`SELECT type, source, detail, created_at AS "createdAt" FROM payment_events WHERE payment_id = $1 ORDER BY id`, [id]);
    delete payment.raw;
    return { payment, events };
  }

  /** "Check again": ask Razorpay now, with a fresh set of 3 checks. */
  async adminRecheck(id: string, adminId: string) {
    const p = await this.payments.findOne({ where: { id } });
    if (!p) throw AppError.notFound({ entity: 'payment' });
    if (!['created', 'review', 'failed', 'expired', 'refund_pending'].includes(p.status)) return this.adminDetail(id);
    if (p.status !== 'refund_pending') await this.payments.update({ id }, { status: 'created', checkAttempts: 0, nextCheckAt: new Date() });
    await this.event(this.db, id, 'recheck_requested', 'admin', { by: adminId });
    await this.audit.record({ adminId, action: 'payment.recheck', targetType: 'payment', targetId: id, meta: {} });
    await this.checkOne(id, 'admin');
    return this.adminDetail(id);
  }

  /**
   * Admin-only full refund. Idempotent: the payment is marked refund_pending (row locked) before
   * Razorpay is called, so a second click or a retry can never refund twice. If Razorpay's answer
   * is lost, the job looks the refund up instead of sending another.
   */
  async adminRefund(id: string, reason: string, adminId: string) {
    const prep = await this.db.transaction(async (em) => {
      const p = await em.getRepository(Payment).findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!p) throw AppError.notFound({ entity: 'payment' });
      if (p.status === 'refunded') return { p, already: true, previous: p.status };
      if (p.status === 'refund_pending') throw new AppError('REFUND_IN_PROGRESS', HttpStatus.CONFLICT);
      if (!p.razorpayPaymentId || (p.status !== 'paid' && p.status !== 'review')) throw new AppError('NOT_REFUNDABLE', HttpStatus.CONFLICT, { status: p.status });
      const previous = p.status;
      p.status = 'refund_pending';
      p.refundReason = reason;
      p.refundedBy = adminId;
      p.nextCheckAt = new Date(Date.now() + 5 * 60_000);
      p.checkAttempts = 0;
      await em.save(p);
      await this.event(em, p.id, 'refund_requested', 'admin', { by: adminId, reason, previous });
      return { p, already: false, previous };
    });
    if (prep.already) return this.adminDetail(id);

    try {
      const refund = await this.gateway.refund(prep.p.razorpayPaymentId!, prep.p.amountPaise, { paymentId: id, reason: reason.slice(0, 200) });
      await this.audit.record({ adminId, action: 'payment.refund', targetType: 'payment', targetId: id, meta: { reason, refundId: refund.id, amountPaise: prep.p.amountPaise } });
      await this.markRefunded(id, refund.id, 'admin');
    } catch (err) {
      if (err instanceof GatewayUnavailable) {
        // Unknown whether Razorpay got it: the job will look it up (never send a second refund).
        await this.payments.update({ id }, { lastError: `Refund sent, answer lost: ${err.message}` });
        await this.event(this.db, id, 'refund_unconfirmed', 'admin', { message: err.message });
        return this.adminDetail(id);
      }
      // Razorpay refused: nothing was refunded; put the payment back as it was.
      const message = err instanceof Error ? err.message : String(err);
      await this.payments.update({ id }, { status: prep.previous, lastError: `Refund refused: ${message}`, nextCheckAt: null });
      await this.event(this.db, id, 'refund_failed', 'admin', { message });
      throw new AppError('REFUND_FAILED', HttpStatus.BAD_GATEWAY);
    }
    return this.adminDetail(id);
  }

  private async checkRefund(p: Payment, source: Source): Promise<PaymentStatus> {
    const attempt = p.checkAttempts + 1;
    try {
      const refunds = await this.gateway.refundsOf(p.razorpayPaymentId!);
      const done = refunds.find((r) => r.status === 'processed' || r.status === 'pending');
      if (done) {
        await this.markRefunded(p.id, done.id, source);
        return 'refunded';
      }
    } catch (err) {
      await this.event(this.db, p.id, 'check_failed', source, { attempt, message: err instanceof Error ? err.message : String(err) });
    }
    if (attempt >= MAX_CHECKS) {
      // Razorpay has no refund for it: it never went through. Back to paid, admin can try again.
      await this.payments.update({ id: p.id }, { status: 'paid', checkAttempts: attempt, nextCheckAt: null, lastError: 'Refund not found at Razorpay' });
      await this.event(this.db, p.id, 'refund_failed', source, { why: 'No refund at Razorpay after 3 checks' });
      return 'paid';
    }
    await this.payments.update({ id: p.id }, { checkAttempts: attempt, nextCheckAt: new Date(Date.now() + CHECK_AFTER_MINUTES[attempt] * 60_000) });
    return 'refund_pending';
  }

  /** Refund confirmed: payment refunded, its plan cancelled, worker re-checked. Idempotent. */
  private async markRefunded(paymentId: string, refundId: string, source: Source) {
    const done = await this.db.transaction(async (em) => {
      const p = await em.getRepository(Payment).findOne({ where: { id: paymentId }, lock: { mode: 'pessimistic_write' } });
      if (!p || p.status === 'refunded') return null;
      p.status = 'refunded';
      p.refundId = refundId;
      p.refundedAt = new Date();
      p.nextCheckAt = null;
      p.lastError = null;
      await em.save(p);
      await em.query(`UPDATE subscriptions SET status = 'cancelled' WHERE id = $1`, [p.subscriptionId]);
      await em.getRepository(LedgerEntry).insert([
        { paymentId: p.id, account: 'plan_revenue', direction: 'debit', amountPaise: p.amountPaise },
        { paymentId: p.id, account: 'razorpay_clearing', direction: 'credit', amountPaise: p.amountPaise },
      ]);
      await this.event(em, p.id, 'refunded', source, { refundId });
      return p;
    });
    if (done) {
      await this.workerChanged(done.workerId);
      await this.notifier.refunded(done.workerId, done.amountPaise);
    }
  }
}

/** TypeORM returns [rows, rowCount] for UPDATE/DELETE … RETURNING, but plain rows for SELECT/INSERT. */
function returnedRows<T = Record<string, unknown>>(result: unknown): T[] {
  return (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result) as T[];
}
