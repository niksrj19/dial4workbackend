import { api, clearOtpCooldown, createTestApp, ids, loginAs, loginWithPhone, onboardWorker, staff, TestContext } from './helpers';

/** Play Store rule: people can delete their own account from inside the app. */
describe('Delete my account', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
  }, 60_000);
  afterAll(async () => {
    await ctx.app.close();
  });

  const del = (auth: Record<string, string>, confirm = 'DELETE') => ctx.http().post(api('/me/delete-account')).set(auth).send({ confirm });

  it('needs the exact confirmation word', async () => {
    const c = await loginAs(ctx, 'customer');
    await del(c.auth, 'yes').expect(400);
    await ctx.http().get(api('/me')).set(c.auth).expect(200);
  });

  it('a customer is removed completely and signed out at once; the worker they contacted is untouched', async () => {
    const w = await onboardWorker(ctx, { name: 'Kept Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    const c = await loginAs(ctx, 'customer', 'Leaving Customer');
    await ctx.http().post(api(`/workers/${w.userId}/reveal`)).set(c.auth).send({ skillId: ref.plumberId }).expect(200);

    const res = await del(c.auth).expect(200);
    expect(res.body).toEqual({ deleted: true, keptPaymentRecords: false });

    expect((await ctx.http().get(api('/me')).set(c.auth).expect(401)).body.code).toBe('SESSION_ENDED');
    await ctx.http().post(api('/auth/refresh')).send({ refreshToken: c.refreshToken }).expect(401);
    expect(await ctx.db.query(`SELECT 1 FROM users WHERE id = $1`, [c.userId])).toHaveLength(0);
    expect(await ctx.db.query(`SELECT 1 FROM contact_leads WHERE customer_id = $1`, [c.userId])).toHaveLength(0);
    await ctx.http().get(api(`/workers/${w.userId}`)).expect(200);

    // Signing in again with the same number starts a fresh, empty account.
    await clearOtpCooldown(ctx, c.phone);
    const again = await loginWithPhone(ctx, c.phone);
    expect(again.userId).not.toBe(c.userId);
  });

  it('a worker who paid keeps the payment record, but nothing that identifies them', async () => {
    const w = await onboardWorker(ctx, { name: 'Paid Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    const [plan] = await ctx.db.query(`SELECT id FROM plans WHERE code = 'monthly'`);
    const [sub] = await ctx.db.query(
      `INSERT INTO subscriptions (worker_id, plan_id, status, starts_at, ends_at) VALUES ($1, $2, 'active', now(), now() + interval '30 days') RETURNING id`,
      [w.userId, plan.id],
    );
    await ctx.db.query(
      `INSERT INTO payments (subscription_id, worker_id, plan_id, razorpay_order_id, razorpay_payment_id, amount_paise, status, paid_at)
       VALUES ($1, $2, $3, $4, $5, 2500, 'paid', now())`,
      [sub.id, w.userId, plan.id, `order_del_${Date.now()}`, `pay_del_${Date.now()}`],
    );

    const res = await del(w.auth).expect(200);
    expect(res.body.keptPaymentRecords).toBe(true);

    const [u] = await ctx.db.query(`SELECT name, phone, email, photo_url, roles, status FROM users WHERE id = $1`, [w.userId]);
    expect(u).toEqual({ name: null, phone: null, email: null, photo_url: null, roles: [], status: 'suspended' });
    expect(await ctx.db.query(`SELECT 1 FROM payments WHERE worker_id = $1 AND status = 'paid'`, [w.userId])).toHaveLength(1);
    expect(await ctx.db.query(`SELECT 1 FROM worker_search WHERE worker_id = $1`, [w.userId])).toHaveLength(0);
    expect(await ctx.db.query(`SELECT 1 FROM worker_skills WHERE worker_id = $1`, [w.userId])).toHaveLength(0);
    expect(await ctx.db.query(`SELECT 1 FROM consents WHERE user_id = $1`, [w.userId])).toHaveLength(0);
    const [p] = await ctx.db.query(`SELECT bio, area_id, is_listed FROM worker_profiles WHERE user_id = $1`, [w.userId]);
    expect(p).toEqual({ bio: null, area_id: null, is_listed: false });

    expect((await ctx.http().get(api('/me')).set(w.auth).expect(401)).body.code).toBe('SESSION_ENDED');
    await ctx.http().get(api(`/workers/${w.userId}`)).expect(404);
    await clearOtpCooldown(ctx, w.phone);
    const again = await loginWithPhone(ctx, w.phone);
    expect(again.userId).not.toBe(w.userId);
  });

  it('staff cannot delete their own account (a super admin removes staff)', async () => {
    const ops = await staff(ctx, ['ops_admin']);
    await del(ops.auth).expect(403);
    await ctx.http().get(api('/me')).set(ops.auth).expect(200);
  });
});
