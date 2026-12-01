import { PaymentsService } from '../src/modules/payments/payments.service';
import { BillingNotifier } from '../src/modules/payments/billing-notifier';
import { SearchIndexer } from '../src/modules/search/search-indexer.service';
import {
  api,
  checkoutSuccess,
  createTestApp,
  ids,
  loginAs,
  onboardWorker,
  Session,
  signedWebhook,
  staff,
  superAdmin,
  TEST_KEY_SECRET,
  TEST_WEBHOOK_SECRET,
  TestContext,
} from './helpers';

const DAY = 86_400_000;

describe('Payments: free leads, plans, Razorpay (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;
  let admin: Session;
  let ops: Session;
  let worker: Session;
  let other: Session;
  let service: PaymentsService;
  let monthlyId: number;
  let yearlyId: number;

  const reveal = async (workerId: string) => {
    const c = await loginAs(ctx, 'customer');
    return ctx.http().post(api(`/workers/${workerId}/reveal`)).set(c.auth).send({ skillId: ref.plumberId });
  };
  const inSearch = async (workerId: string) => (await ctx.db.query(`SELECT count(*)::int AS n FROM worker_search WHERE worker_id = $1`, [workerId]))[0].n > 0;
  const billing = async (s: Session) => (await ctx.http().get(api('/workers/me/billing')).set(s.auth).expect(200)).body;
  const payment = async (orderId: string) => (await ctx.db.query(`SELECT * FROM payments WHERE razorpay_order_id = $1`, [orderId]))[0];
  const order = async (s: Session, planId: number) => (await ctx.http().post(api('/payments/orders')).set(s.auth).send({ planId }).expect(201)).body;
  const webhook = (body: unknown, secret = TEST_WEBHOOK_SECRET) => {
    const { raw, signature } = signedWebhook(body, secret);
    return ctx.http().post(api('/webhooks/razorpay')).set('Content-Type', 'application/json').set('x-razorpay-signature', signature).send(raw);
  };
  /** Make a payment's next check due now and run the every-minute job once. */
  const runCheck = async (orderId: string) => {
    await ctx.db.query(`UPDATE payments SET next_check_at = now() - interval '1 second' WHERE razorpay_order_id = $1 AND next_check_at IS NOT NULL`, [orderId]);
    await service.reconcileDue();
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    service = ctx.app.get(PaymentsService);
    ref = await ids(ctx);
    admin = await superAdmin(ctx);
    ops = await staff(ctx, ['ops_admin']);
    worker = await onboardWorker(ctx, { name: 'Paying Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    other = await onboardWorker(ctx, { name: 'Other Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    const plans = await ctx.db.query(`SELECT id, code FROM plans`);
    monthlyId = plans.find((p: { code: string }) => p.code === 'monthly').id;
    yearlyId = plans.find((p: { code: string }) => p.code === 'yearly').id;
  }, 60_000);
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('payments OFF (default)', () => {
    it('everything is free; plan endpoints say PAYMENTS_DISABLED', async () => {
      const b = await billing(worker);
      expect(b).toMatchObject({ paymentsEnabled: false, hasAccess: true, plans: [] });
      expect((await ctx.http().get(api('/plans')).set(worker.auth).expect(403)).body.code).toBe('PAYMENTS_DISABLED');
      expect((await ctx.http().post(api('/payments/orders')).set(worker.auth).send({ planId: monthlyId }).expect(403)).body.code).toBe('PAYMENTS_DISABLED');
      await reveal(worker.userId).then((r) => expect(r.status).toBe(200));
      const [lead] = await ctx.db.query(`SELECT credit_source FROM contact_leads WHERE worker_id = $1`, [worker.userId]);
      expect(lead.credit_source).toBe('free_mode'); // does not use up free leads
    });

    it('a webhook without a valid signature is refused', async () => {
      await ctx.http().post(api('/webhooks/razorpay')).send({ event: 'payment.captured' }).expect(401);
      const res = await webhook({ event: 'payment.captured' }, 'wrong-secret');
      expect(res.status).toBe(401);
    });
  });

  describe('switching payments on', () => {
    it('only super admin can; keys come from .env, never from the admin panel', async () => {
      await ctx.http().put(api('/admin/settings/payments_enabled')).set(ops.auth).send({ value: true }).expect(403);
      await ctx.http().put(api('/admin/settings/payments_enabled')).set(admin.auth).send({ value: true }).expect(200);
      await ctx.http().put(api('/admin/integrations/razorpay')).set(admin.auth).send({}).expect(404);
      const cfg = (await ctx.http().get(api('/config')).expect(200)).body;
      expect(cfg).toMatchObject({ payments_enabled: true, free_leads_total: 50, referral_bonus_leads: 10 });
    });

    it('free allowance is super-admin only; referral bonus is ops too', async () => {
      await ctx.http().put(api('/admin/settings/free_leads_total')).set(ops.auth).send({ value: 3 }).expect(403);
      await ctx.http().put(api('/admin/settings/free_leads_total')).set(admin.auth).send({ value: 3 }).expect(200);
      await ctx.http().put(api('/admin/settings/referral_bonus_leads')).set(ops.auth).send({ value: 2 }).expect(200);
    });
  });

  describe('free leads', () => {
    it('counts down, and at 0 the worker is hidden from customers', async () => {
      expect(await billing(worker)).toMatchObject({ paymentsEnabled: true, freeTotal: 3, freeUsed: 0, freeLeft: 3, hasAccess: true });
      for (let i = 0; i < 3; i++) expect((await reveal(worker.userId)).status).toBe(200);
      expect(await billing(worker)).toMatchObject({ freeUsed: 3, freeLeft: 0, hasAccess: false, activePlan: null });
      expect(await inSearch(worker.userId)).toBe(false);
      const profile = await ctx.http().get(api(`/workers/${worker.userId}`)).expect(200);
      expect(profile.body.isAvailable).toBe(false);
      const blocked = await reveal(worker.userId);
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe('NO_LEAD_CREDITS');
      const [note] = await ctx.db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1`, [worker.userId]);
      expect(note.n).toBeGreaterThan(0);
    });
  });

  describe('buying a plan with Checkout', () => {
    let orderId: string;
    let paymentId: string;

    it('creates one order even when "Pay" is tapped twice; only the public key id is returned', async () => {
      const a = await order(worker, monthlyId);
      const b = await order(worker, monthlyId);
      expect(b.orderId).toBe(a.orderId);
      expect(b.reused).toBe(true);
      expect(a).toMatchObject({ amountPaise: 2500, currency: 'INR', keyId: 'rzp_test_FAKEKEY123' });
      const text = JSON.stringify(a);
      expect(text).not.toContain(TEST_KEY_SECRET);
      expect(text).not.toContain(TEST_WEBHOOK_SECRET);
      expect(ctx.razorpay.orders).toHaveLength(1);
      orderId = a.orderId;
    });

    it('Razorpay unreachable when creating the order: clear error, nothing saved', async () => {
      ctx.razorpay.down = true;
      try {
        const res = await ctx.http().post(api('/payments/orders')).set(other.auth).send({ planId: yearlyId }).expect(503);
        expect(res.body.code).toBe('PAYMENT_GATEWAY_UNAVAILABLE');
      } finally {
        ctx.razorpay.down = false;
      }
      expect((await ctx.db.query(`SELECT count(*)::int AS n FROM subscriptions WHERE worker_id = $1`, [other.userId]))[0].n).toBe(0);
    });

    it('the price always comes from the server', async () => {
      await ctx.http().post(api('/payments/orders')).set(worker.auth).send({ planId: monthlyId, amountPaise: 100 }).expect(400);
      await ctx.http().post(api('/payments/orders')).set(worker.auth).send({ planId: 99999 }).expect(404);
    });

    it("another worker can't confirm or even see this order", async () => {
      const res = await ctx.http().post(api('/payments/verify')).set(other.auth).send(checkoutSuccess(orderId)).expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
      const mine = await ctx.http().get(api('/workers/me/payments')).set(other.auth).expect(200);
      expect(mine.body).toHaveLength(0);
    });

    it('a wrong signature never marks the payment paid', async () => {
      const res = await ctx.http().post(api('/payments/verify')).set(worker.auth).send(checkoutSuccess(orderId, 'pay_FORGED123', 'not-the-secret')).expect(400);
      expect(res.body.code).toBe('PAYMENT_SIGNATURE_INVALID');
      expect((await payment(orderId)).status).toBe('created');
    });

    it('a correct signature activates the plan and the worker is visible again', async () => {
      const success = checkoutSuccess(orderId);
      paymentId = success.razorpay_payment_id;
      const res = await ctx.http().post(api('/payments/verify')).set(worker.auth).send(success).expect(200);
      expect(res.body.status).toBe('paid');
      expect(res.body.billing.activePlan.planCode).toBe('monthly');
      expect(res.body.billing.hasAccess).toBe(true);
      expect(await inSearch(worker.userId)).toBe(true);
      expect((await reveal(worker.userId)).status).toBe(200);
      const [lead] = await ctx.db.query(`SELECT credit_source FROM contact_leads WHERE worker_id = $1 ORDER BY revealed_at DESC LIMIT 1`, [worker.userId]);
      expect(lead.credit_source).toBe('plan');
    });

    it('confirming again (Checkout retry or webhook) does nothing more', async () => {
      await ctx.http().post(api('/payments/verify')).set(worker.auth).send(checkoutSuccess(orderId, paymentId)).expect(200);
      await webhook({ event: 'payment.captured', payload: { payment: { entity: { id: paymentId, order_id: orderId, amount: 2500, status: 'captured' } } } }).expect(200);
      const p = await payment(orderId);
      expect(p.status).toBe('paid');
      const [{ ledger }] = await ctx.db.query(`SELECT count(*)::int AS ledger FROM ledger_entries WHERE payment_id = $1`, [p.id]);
      expect(ledger).toBe(2);
      const [{ subs }] = await ctx.db.query(`SELECT count(*)::int AS subs FROM subscriptions WHERE worker_id = $1 AND status = 'active'`, [worker.userId]);
      expect(subs).toBe(1);
      const [{ dup }] = await ctx.db.query(`SELECT count(*)::int AS dup FROM payment_events WHERE payment_id = $1 AND type = 'duplicate_confirmation'`, [p.id]);
      expect(dup).toBe(2);
    });

    it('a second plan is added on top: it starts when the first ends (webhook only)', async () => {
      const y = await order(worker, yearlyId);
      const captured = ctx.razorpay.capture(y.orderId);
      await webhook({ event: 'order.paid', payload: { payment: { entity: captured } } }).expect(200);
      const subs = await ctx.db.query(`SELECT starts_at, ends_at FROM subscriptions WHERE worker_id = $1 AND status = 'active' ORDER BY starts_at`, [worker.userId]);
      expect(subs).toHaveLength(2);
      expect(new Date(subs[1].starts_at).getTime()).toBe(new Date(subs[0].ends_at).getTime());
      const b = await billing(worker);
      expect(new Date(b.paidUntil).getTime()).toBe(new Date(subs[0].ends_at).getTime() + 365 * DAY);
      expect(b.activePlan.planCode).toBe('monthly');
    });

    it('an amount that does not match goes to review instead of activating', async () => {
      const o = await order(other, monthlyId);
      await webhook({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_LOWAMOUNT1', order_id: o.orderId, amount: 100, status: 'captured' } } } }).expect(200);
      expect((await payment(o.orderId)).status).toBe('review');
    });
  });

  describe('when nobody confirms: up to 3 checks with Razorpay', () => {
    it('finds a captured payment and activates it', async () => {
      const w = await onboardWorker(ctx, { name: 'Job Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      const o = await order(w, monthlyId);
      ctx.razorpay.capture(o.orderId);
      await runCheck(o.orderId);
      expect((await payment(o.orderId)).status).toBe('paid');
      expect((await billing(w)).activePlan.planCode).toBe('monthly');
    });

    it('Razorpay not answering 3 times → review for admin, then no more checks', async () => {
      const w = await onboardWorker(ctx, { name: 'Down Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      const o = await order(w, monthlyId);
      ctx.razorpay.down = true;
      try {
        await runCheck(o.orderId);
        expect((await payment(o.orderId)).status).toBe('created');
        await runCheck(o.orderId);
        await runCheck(o.orderId);
      } finally {
        ctx.razorpay.down = false;
      }
      const p = await payment(o.orderId);
      expect(p).toMatchObject({ status: 'review', check_attempts: 3, next_check_at: null });
      await runCheck(o.orderId);
      expect((await payment(o.orderId)).check_attempts).toBe(3);
    });

    it('no payment after 3 checks → expired, plan not started', async () => {
      const w = await onboardWorker(ctx, { name: 'Gone Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      const o = await order(w, monthlyId);
      for (let i = 0; i < 3; i++) await runCheck(o.orderId);
      const p = await payment(o.orderId);
      expect(p.status).toBe('expired');
      const [sub] = await ctx.db.query(`SELECT status FROM subscriptions WHERE id = $1`, [p.subscription_id]);
      expect(sub.status).toBe('cancelled');
    });

    it('admin "Check again" finds a payment Razorpay later reports', async () => {
      const [p] = await ctx.db.query(`SELECT id, razorpay_order_id FROM payments WHERE status = 'review' AND razorpay_payment_id IS NULL LIMIT 1`);
      ctx.razorpay.capture(p.razorpay_order_id);
      const res = await ctx.http().post(api(`/admin/payments/${p.id}/recheck`)).set(ops.auth).expect(200);
      expect(res.body.payment.status).toBe('paid');
      expect(res.body.events.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['recheck_requested', 'paid']));
    });
  });

  describe('admin dashboard and refunds', () => {
    it('lists payments with totals; workers and analysts cannot refund', async () => {
      const analyst = await staff(ctx, ['analyst']);
      const list = await ctx.http().get(api('/admin/payments?limit=50')).set(analyst.auth).expect(200);
      expect(list.body.summary.counts.paid).toBeGreaterThanOrEqual(3);
      expect(list.body.summary.counts.review).toBe(1); // the amount mismatch
      expect(list.body.summary.mode).toBe('test');
      expect(JSON.stringify(list.body)).not.toContain(TEST_KEY_SECRET);
      await ctx.http().get(api('/admin/payments')).set(worker.auth).expect(403);
      const id = list.body.items[0].id;
      await ctx.http().post(api(`/admin/payments/${id}/refund`)).set(analyst.auth).send({ reason: 'not allowed' }).expect(403);
      await ctx.http().post(api(`/admin/payments/${id}/refund`)).set(worker.auth).send({ reason: 'not allowed' }).expect(403);
    });

    it('refunds once even if clicked twice; the refunded plan stops', async () => {
      const [p] = await ctx.db.query(
        `SELECT p.id, p.subscription_id FROM payments p JOIN plans pl ON pl.id = p.plan_id WHERE p.worker_id = $1 AND pl.code = 'yearly'`,
        [worker.userId],
      );
      const first = await ctx.http().post(api(`/admin/payments/${p.id}/refund`)).set(ops.auth).send({ reason: 'Paid twice by mistake' }).expect(200);
      expect(first.body.payment.status).toBe('refunded');
      const second = await ctx.http().post(api(`/admin/payments/${p.id}/refund`)).set(ops.auth).send({ reason: 'Paid twice by mistake' }).expect(200);
      expect(second.body.payment.status).toBe('refunded');
      expect(ctx.razorpay.refundCalls).toBe(1);
      const [sub] = await ctx.db.query(`SELECT status FROM subscriptions WHERE id = $1`, [p.subscription_id]);
      expect(sub.status).toBe('cancelled');
      expect((await billing(worker)).activePlan.planCode).toBe('monthly'); // the other plan still runs
    });

    it('Razorpay refusing a refund changes nothing', async () => {
      const [p] = await ctx.db.query(`SELECT id FROM payments WHERE status = 'paid' AND worker_id = $1`, [worker.userId]);
      ctx.razorpay.refuseRefund = true;
      try {
        const res = await ctx.http().post(api(`/admin/payments/${p.id}/refund`)).set(admin.auth).send({ reason: 'test refusal' }).expect(502);
        expect(res.body.code).toBe('REFUND_FAILED');
      } finally {
        ctx.razorpay.refuseRefund = false;
      }
      expect((await ctx.db.query(`SELECT status FROM payments WHERE id = $1`, [p.id]))[0].status).toBe('paid');
    });

    it('lost refund answer: never refunds twice; the job looks it up', async () => {
      const [p] = await ctx.db.query(`SELECT id, razorpay_order_id FROM payments WHERE status = 'paid' AND worker_id = $1`, [worker.userId]);
      ctx.razorpay.down = true;
      try {
        const res = await ctx.http().post(api(`/admin/payments/${p.id}/refund`)).set(admin.auth).send({ reason: 'network test' }).expect(200);
        expect(res.body.payment.status).toBe('refund_pending');
        await ctx.http().post(api(`/admin/payments/${p.id}/refund`)).set(admin.auth).send({ reason: 'network test' }).expect(409);
      } finally {
        ctx.razorpay.down = false;
      }
      // The fake never received it, so after 3 look-ups it goes back to paid (admin may try again).
      for (let i = 0; i < 3; i++) await runCheck(p.razorpay_order_id);
      expect((await ctx.db.query(`SELECT status FROM payments WHERE id = $1`, [p.id]))[0].status).toBe('paid');
    });

    it('unpaid orders cannot be refunded', async () => {
      const [p] = await ctx.db.query(`SELECT id FROM payments WHERE status = 'expired' LIMIT 1`);
      expect((await ctx.http().post(api(`/admin/payments/${p.id}/refund`)).set(ops.auth).send({ reason: 'nothing to refund' }).expect(409)).body.code).toBe('NOT_REFUNDABLE');
    });
  });

  describe('referral bonus', () => {
    it('the inviting worker gets the admin-set bonus once the new worker goes live, once', async () => {
      const inviter = await onboardWorker(ctx, { name: 'Inviter', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      const { code } = (await ctx.http().get(api('/workers/me/referral')).set(inviter.auth).expect(200)).body;
      const newbie = await loginAs(ctx, 'worker', 'Newbie');
      await ctx.http().post(api('/me/referral')).set(newbie.auth).send({ code }).expect(201);
      expect((await billing(inviter)).bonusLeads).toBe(0);
      await ctx.http().put(api('/workers/me/skills')).set(newbie.auth).send({ skillIds: [ref.plumberId] }).expect(200);
      await ctx.http().put(api('/workers/me/profile')).set(newbie.auth).send({ experienceBand: '1-3', areaId: ref.vaishaliId }).expect(200);
      await ctx.http().post(api(`/agreements/${ref.agreementId}/accept`)).set(newbie.auth).expect(201);
      await ctx.http().put(api('/me/consents')).set(newbie.auth).send({ consents: [{ purpose: 'show_phone', granted: true }] }).expect(200);
      expect(await billing(inviter)).toMatchObject({ bonusLeads: 2, freeLeft: 5 });
      // Going live again (e.g. after editing the profile) does not pay twice.
      await ctx.http().put(api('/workers/me/profile')).set(newbie.auth).send({ experienceBand: '3-5', areaId: ref.vaishaliId }).expect(200);
      expect((await billing(inviter)).bonusLeads).toBe(2);
    });
  });

  describe('hourly job: plan expiry and reminders', () => {
    it('ends finished plans for the right worker and reminds only once', async () => {
      const w = await onboardWorker(ctx, { name: 'Expiring Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      await ctx.db.query(
        `INSERT INTO subscriptions (worker_id, plan_id, status, starts_at, ends_at) VALUES
           ($1, $2, 'active', now() - interval '31 days', now() - interval '1 minute'),
           ($1, $2, 'active', now(), now() + interval '1 day')`,
        [w.userId, monthlyId],
      );
      const reindexed: unknown[] = [];
      const indexer = ctx.app.get(SearchIndexer);
      const realReindex = indexer.reindex.bind(indexer);
      const reindexSpy = jest.spyOn(indexer, 'reindex').mockImplementation((id: string) => (reindexed.push(id), realReindex(id)));
      const remindSpy = jest.spyOn(ctx.app.get(BillingNotifier), 'planEndingSoon');
      try {
        const res = await service.expireAndRemind();
        expect(res.ended).toBe(1);
        expect(reindexed).toEqual([w.userId]); // never undefined
        await service.expireAndRemind(); // next hour: no second reminder
        expect(remindSpy.mock.calls.filter((c) => c[0] === w.userId)).toHaveLength(1);
      } finally {
        reindexSpy.mockRestore();
        remindSpy.mockRestore();
      }
      const statuses = await ctx.db.query(`SELECT status FROM subscriptions WHERE worker_id = $1 ORDER BY ends_at`, [w.userId]);
      expect(statuses.map((r: { status: string }) => r.status)).toEqual(['expired', 'active']);
    });
  });

  describe('admin: delete or disable users', () => {
    it('super admin deletes a user completely; their token stops working at once', async () => {
      const c = await loginAs(ctx, 'customer', 'Delete Me');
      await ctx.http().get(api('/me')).set(c.auth).expect(200);
      await ctx.http().post(api(`/admin/users/${c.userId}/delete`)).set(ops.auth).send({ reason: 'dummy account' }).expect(403);
      await ctx.http().post(api(`/admin/users/${c.userId}/delete`)).set(admin.auth).send({ reason: 'dummy account' }).expect(200);
      await ctx.http().get(api('/me')).set(c.auth).expect(401);
      expect((await ctx.db.query(`SELECT count(*)::int AS n FROM users WHERE id = $1`, [c.userId]))[0].n).toBe(0);
    });

    it('a worker with leads and reviews is removed with all of it', async () => {
      const w = await onboardWorker(ctx, { name: 'Leaving Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      expect((await reveal(w.userId)).status).toBe(200);
      await ctx.http().post(api(`/admin/users/${w.userId}/delete`)).set(admin.auth).send({ reason: 'test account' }).expect(200);
      expect((await ctx.db.query(`SELECT count(*)::int AS n FROM contact_leads WHERE worker_id = $1`, [w.userId]))[0].n).toBe(0);
      expect(await inSearch(w.userId)).toBe(false);
    });

    it('users with payments, staff and yourself cannot be deleted', async () => {
      const res = await ctx.http().post(api(`/admin/users/${worker.userId}/delete`)).set(admin.auth).send({ reason: 'has payments' }).expect(409);
      expect(res.body.code).toBe('USER_HAS_PAYMENTS');
      await ctx.http().post(api(`/admin/users/${ops.userId}/delete`)).set(admin.auth).send({ reason: 'staff member' }).expect(403);
      await ctx.http().post(api(`/admin/users/${admin.userId}/delete`)).set(admin.auth).send({ reason: 'myself here' }).expect(403);
    });

    it('a disabled user is locked out straight away', async () => {
      const c = await loginAs(ctx, 'customer', 'Disable Me');
      await ctx.http().patch(api(`/admin/users/${c.userId}/status`)).set(ops.auth).send({ status: 'suspended', reason: 'spam' }).expect(200);
      await ctx.http().get(api('/me')).set(c.auth).expect(401);
    });
  });
});
