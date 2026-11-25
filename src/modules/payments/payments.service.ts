import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, MoreThan, Repository } from 'typeorm';
import { AppError } from '../../common/errors/app-error';
import { AnalyticsService } from '../analytics/analytics.service';
import { AuditService } from '../audit/audit.service';
import { IntegrationsService } from '../settings/integrations.service';
import { SettingsService } from '../settings/settings.service';
import { CreatePlanDto } from './dto/payments.dto';
import { LedgerEntry, Payment, Plan, Subscription } from './entities/payment.entities';
import { RazorpayGateway } from './razorpay.gateway';

interface RazorpayWebhook {
  event: string;
  payload?: {
    payment?: { entity?: { id: string; order_id: string; amount: number; status: string } };
    order?: { entity?: { id: string } };
  };
}

/**
 * Worker plans paid through Razorpay. Fully built, but every entry point checks the
 * `payments_enabled` flag, which a super admin turns on from the admin panel.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @InjectRepository(Plan) private readonly plans: Repository<Plan>,
    @InjectRepository(Subscription) private readonly subscriptions: Repository<Subscription>,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly settings: SettingsService,
    private readonly integrations: IntegrationsService,
    private readonly gateway: RazorpayGateway,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditService,
  ) {}

  private async assertEnabled() {
    if (!(await this.settings.get('payments_enabled'))) throw new AppError('PAYMENTS_DISABLED', HttpStatus.FORBIDDEN);
  }

  private async credentials() {
    const mode = await this.settings.get('payments_mode');
    const creds = await this.integrations.getRazorpay(mode);
    if (!creds) throw new AppError('PAYMENT_KEYS_MISSING', HttpStatus.SERVICE_UNAVAILABLE);
    return creds;
  }

  async listActivePlans() {
    await this.assertEnabled();
    return this.plans.find({ where: { isActive: true }, order: { pricePaise: 'ASC' } });
  }

  /** Creates a pending subscription + Razorpay order. The app opens Razorpay Checkout with the result. */
  async createOrder(workerId: string, planId: number) {
    await this.assertEnabled();
    const plan = await this.plans.findOne({ where: { id: planId, isActive: true } });
    if (!plan) throw AppError.notFound({ entity: 'plan' });
    const creds = await this.credentials();

    const sub = await this.subscriptions.save(this.subscriptions.create({ workerId, planId, status: 'pending' }));
    const order = await this.gateway.createOrder(creds, plan.pricePaise, `sub_${sub.id.slice(0, 30)}`, { subscriptionId: sub.id, workerId });
    await this.payments.save(
      this.payments.create({ subscriptionId: sub.id, workerId, razorpayOrderId: order.id, amountPaise: plan.pricePaise }),
    );
    return { orderId: order.id, amountPaise: plan.pricePaise, currency: 'INR', keyId: creds.keyId, subscriptionId: sub.id };
  }

  /**
   * Razorpay → us. Signature-checked and idempotent: the same event delivered twice
   * activates the plan once.
   */
  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined) {
    await this.assertEnabled();
    const creds = await this.credentials();
    if (!rawBody || !signature || !this.gateway.verifyWebhookSignature(rawBody, signature, creds.webhookSecret)) {
      throw new AppError('WEBHOOK_SIGNATURE_INVALID', HttpStatus.UNAUTHORIZED);
    }
    const event = JSON.parse(rawBody.toString('utf8')) as RazorpayWebhook;
    const pay = event.payload?.payment?.entity;
    if (!pay?.order_id) return { handled: false };

    if (event.event === 'payment.failed') {
      await this.payments.update({ razorpayOrderId: pay.order_id, status: 'created' }, { status: 'failed', razorpayPaymentId: pay.id, raw: event as never });
      return { handled: true };
    }
    if (event.event !== 'payment.captured' && event.event !== 'order.paid') return { handled: false };

    await this.db.transaction(async (em) => {
      const payment = await em.getRepository(Payment).findOne({ where: { razorpayOrderId: pay.order_id }, lock: { mode: 'pessimistic_write' } });
      if (!payment || payment.status === 'paid') return; // unknown or already processed
      if (pay.amount !== payment.amountPaise) {
        this.logger.error(`Amount mismatch for order ${pay.order_id}: ${pay.amount} != ${payment.amountPaise}`);
        return;
      }
      payment.status = 'paid';
      payment.razorpayPaymentId = pay.id;
      payment.raw = event as never;
      await em.save(payment);

      const sub = await em.getRepository(Subscription).findOneOrFail({ where: { id: payment.subscriptionId } });
      const plan = await em.getRepository(Plan).findOneOrFail({ where: { id: sub.planId } });
      const now = new Date();
      sub.status = 'active';
      sub.startsAt = now;
      sub.endsAt = new Date(now.getTime() + plan.durationDays * 86_400_000);
      sub.creditsLeft = plan.leadCredits;
      await em.save(sub);

      await em.getRepository(LedgerEntry).insert([
        { paymentId: payment.id, account: 'razorpay_clearing', direction: 'debit', amountPaise: payment.amountPaise },
        { paymentId: payment.id, account: 'plan_revenue', direction: 'credit', amountPaise: payment.amountPaise },
      ]);
      await this.analytics.track({ eventName: 'plan_purchased', userId: payment.workerId, workerId: payment.workerId, props: { planCode: plan.code, amountPaise: payment.amountPaise } });
    });
    return { handled: true };
  }

  async mySubscription(workerId: string) {
    const enabled = await this.settings.get('payments_enabled');
    if (!enabled) return { paymentsEnabled: false, subscription: null };
    const subscription = await this.subscriptions.findOne({
      where: { workerId, status: 'active', endsAt: MoreThan(new Date()) },
      order: { endsAt: 'DESC' },
    });
    return { paymentsEnabled: true, subscription };
  }

  // ---- admin

  allPlans() {
    return this.plans.find({ order: { id: 'ASC' } });
  }

  async createPlan(dto: CreatePlanDto, adminId: string) {
    const plan = await this.plans.save(this.plans.create({ ...dto, leadCredits: dto.leadCredits ?? null }));
    await this.audit.record({ adminId, action: 'plan.create', targetType: 'plan', targetId: String(plan.id), meta: { ...dto } });
    return plan;
  }

  async revenue(from: string, to: string) {
    const [row] = await this.db.query(
      `SELECT count(*)::int AS "paidCount", COALESCE(sum(amount_paise), 0)::int AS "amountPaise"
       FROM payments WHERE status = 'paid' AND created_at::date BETWEEN $1 AND $2`,
      [from, to],
    );
    const [failed] = await this.db.query(
      `SELECT count(*)::int AS "failedCount" FROM payments WHERE status = 'failed' AND created_at::date BETWEEN $1 AND $2`,
      [from, to],
    );
    return { from, to, ...row, ...failed };
  }
}
