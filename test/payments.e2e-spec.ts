import { api, createTestApp, ids, loginAs, onboardWorker, Session, signWebhook, staff, superAdmin, TestContext } from './helpers';

const KEYS = { keyId: 'rzp_test_ABCDEFGH', keySecret: 'secret_test_12345678', webhookSecret: 'whsec_test_12345678' };

describe('Payments behind the admin switch (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;
  let admin: Session;
  let worker: Session;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
    admin = await superAdmin(ctx);
    worker = await onboardWorker(ctx, { name: 'Paying Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('while payments are OFF (default)', () => {
    it('public config tells the app to hide plans', async () => {
      const res = await ctx.http().get(api('/config')).expect(200);
      expect(res.body.payments_enabled).toBe(false);
    });

    it('every payment endpoint answers PAYMENTS_DISABLED', async () => {
      expect((await ctx.http().get(api('/plans')).set(worker.auth).expect(403)).body.code).toBe('PAYMENTS_DISABLED');
      expect((await ctx.http().post(api('/subscriptions/order')).set(worker.auth).send({ planId: 1 }).expect(403)).body.code).toBe('PAYMENTS_DISABLED');
      expect((await ctx.http().post(api('/webhooks/razorpay')).send({}).expect(403)).body.code).toBe('PAYMENTS_DISABLED');
      const sub = await ctx.http().get(api('/workers/me/subscription')).set(worker.auth).expect(200);
      expect(sub.body).toEqual({ paymentsEnabled: false, subscription: null });
    });

    it('reveals stay free and unlimited — no credits are touched', async () => {
      const c = await loginAs(ctx, 'customer', 'Free Customer');
      await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(c.auth).send({ skillId: ref.plumberId }).expect(200);
    });

    it('cannot be switched on before Razorpay keys exist', async () => {
      const res = await ctx.http().put(api('/admin/settings/payments_enabled')).set(admin.auth).send({ value: true }).expect(409);
      expect(res.body.code).toBe('PAYMENT_KEYS_MISSING');
    });
  });

  describe('admin enters keys', () => {
    it('only super_admin can set keys', async () => {
      const ops = await staff(ctx, ['ops_admin']);
      await ctx.http().put(api('/admin/integrations/razorpay/test')).set(ops.auth).send(KEYS).expect(403);
    });

    it('stores keys encrypted and only ever returns the last 4 characters', async () => {
      const res = await ctx.http().put(api('/admin/integrations/razorpay/test')).set(admin.auth).send(KEYS).expect(200);
      expect(res.body.test.configured).toBe(true);
      expect(res.body.test.keys.key_secret.last4).toBe('5678');
      expect(JSON.stringify(res.body)).not.toContain(KEYS.keySecret);

      const rows = await ctx.db.query(`SELECT ciphertext FROM integration_secrets WHERE provider = 'razorpay'`);
      expect(rows).toHaveLength(3);
      for (const r of rows) expect(r.ciphertext).not.toContain('secret_test');
    });
  });

  describe('while payments are ON', () => {
    let planId: number;

    beforeAll(async () => {
      await ctx.http().put(api('/admin/settings/payments_enabled')).set(admin.auth).send({ value: true }).expect(200);
      const plan = await ctx.http()
        .post(api('/admin/plans'))
        .set(admin.auth)
        .send({ code: 'credits-2', nameEn: '2 lead credits', nameHi: '2 लीड क्रेडिट', pricePaise: 4900, durationDays: 30, leadCredits: 2 })
        .expect(201);
      planId = plan.body.id;
      await ctx.db.query(`UPDATE app_settings SET value = '0' WHERE key = 'free_leads_per_month'`);
      ctx.settings.invalidate();
    });

    it('lists plans and creates an order the app can open in Razorpay Checkout', async () => {
      const plans = await ctx.http().get(api('/plans')).set(worker.auth).expect(200);
      expect(plans.body.map((p: { id: number }) => p.id)).toContain(planId);

      const order = await ctx.http().post(api('/subscriptions/order')).set(worker.auth).send({ planId }).expect(201);
      expect(order.body).toMatchObject({ amountPaise: 4900, currency: 'INR', keyId: KEYS.keyId });
      expect(order.body.orderId).toMatch(/^order_test_/);
    });

    it('a worker with no plan and no free quota cannot receive leads', async () => {
      const c = await loginAs(ctx, 'customer', 'Blocked Customer');
      const res = await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(c.auth).send({ skillId: ref.plumberId }).expect(409);
      expect(res.body.code).toBe('NO_LEAD_CREDITS');
    });

    it('rejects webhooks with a bad signature', async () => {
      const body = JSON.stringify({ event: 'payment.captured' });
      const res = await ctx.http().post(api('/webhooks/razorpay')).set('Content-Type', 'application/json').set('x-razorpay-signature', 'deadbeef').send(body).expect(401);
      expect(res.body.code).toBe('WEBHOOK_SIGNATURE_INVALID');
    });

    it('a valid payment.captured webhook activates the plan once, even if delivered twice', async () => {
      const order = await ctx.http().post(api('/subscriptions/order')).set(worker.auth).send({ planId }).expect(201);
      const body = JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_test_1', order_id: order.body.orderId, amount: 4900, status: 'captured' } } },
      });
      const sig = signWebhook(body, KEYS.webhookSecret);
      for (let i = 0; i < 2; i++) {
        await ctx.http().post(api('/webhooks/razorpay')).set('Content-Type', 'application/json').set('x-razorpay-signature', sig).send(body).expect(200);
      }

      const sub = await ctx.http().get(api('/workers/me/subscription')).set(worker.auth).expect(200);
      expect(sub.body.subscription).toMatchObject({ status: 'active', creditsLeft: 2 });
      const ledger = await ctx.db.query(`SELECT direction, amount_paise FROM ledger_entries ORDER BY direction`);
      expect(ledger).toEqual([
        { direction: 'credit', amount_paise: 4900 },
        { direction: 'debit', amount_paise: 4900 },
      ]);
    });

    it('each new lead uses one credit; when credits run out reveals stop', async () => {
      const customers = await Promise.all([1, 2, 3].map((i) => loginAs(ctx, 'customer', `Credit Customer ${i}`)));
      await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(customers[0].auth).send({ skillId: ref.plumberId }).expect(200);
      await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(customers[1].auth).send({ skillId: ref.plumberId }).expect(200);
      const sub = await ctx.http().get(api('/workers/me/subscription')).set(worker.auth).expect(200);
      expect(sub.body.subscription.creditsLeft).toBe(0);
      await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(customers[2].auth).send({ skillId: ref.plumberId }).expect(409);
      // The same customer tapping again within 24h does not spend another credit
      await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(customers[0].auth).send({ skillId: ref.plumberId }).expect(200);
    });

    it('revenue report counts the paid order', async () => {
      const res = await ctx.http().get(api('/admin/revenue')).set(admin.auth).expect(200);
      expect(res.body).toMatchObject({ paidCount: 1, amountPaise: 4900 });
    });

    it('turning payments off again makes everything free immediately', async () => {
      await ctx.http().put(api('/admin/settings/payments_enabled')).set(admin.auth).send({ value: false }).expect(200);
      const c = await loginAs(ctx, 'customer', 'After Off');
      await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(c.auth).send({ skillId: ref.plumberId }).expect(200);
    });
  });
});
