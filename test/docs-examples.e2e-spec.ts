import { api, createTestApp, ids, onboardWorker, Session, staff, superAdmin, TestContext } from './helpers';

/** Endpoints not exercised elsewhere: checked here so each one is covered by at least one test. */
describe('Remaining endpoints (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;
  let admin: Session;
  let ops: Session;
  let worker: Session;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
    admin = await superAdmin(ctx);
    ops = await staff(ctx, ['ops_admin']);
    worker = await onboardWorker(ctx, { name: 'Docs Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
  }, 60_000);
  afterAll(async () => {
    await ctx.app.close();
  });

  it('agreements and consents', async () => {
    const a = await ctx.http().get(api('/agreements/current?type=worker_partner&lang=hi')).expect(200);
    expect(a.body.id).toBe(ref.agreementId);
    const c = await ctx.http().get(api('/me/consents')).set(worker.auth).expect(200);
    expect(c.body.find((x: { purpose: string }) => x.purpose === 'show_phone').granted).toBe(true);
  });

  it('admin: leads, fraud signals, settings, worker area', async () => {
    await ctx.http().get(api('/admin/leads')).set(ops.auth).expect(200);
    await ctx.http().get(api('/admin/fraud-signals')).set(ops.auth).expect(200);
    const s = await ctx.http().get(api('/admin/settings')).set(ops.auth).expect(200);
    expect(s.body).toHaveProperty('reveal_daily_limit');
    await ctx.http().patch(api(`/admin/workers/${worker.userId}/area`)).set(ops.auth).send({ areaId: ref.panchsheelId }).expect(200);
  });

  it('admin locations: cities, areas, area update', async () => {
    const [st] = await ctx.db.query(`SELECT state_id FROM cities WHERE id = $1`, [ref.ajmerCityId]);
    await ctx.http().get(api(`/admin/locations/states/${st.state_id}/cities`)).set(ops.auth).expect(200);
    await ctx.http().get(api(`/admin/locations/cities/${ref.ajmerCityId}/areas`)).set(ops.auth).expect(200);
    await ctx.http().patch(api(`/admin/locations/areas/${ref.vaishaliId}`)).set(ops.auth).send({ nameEn: 'Vaishali Nagar' }).expect(200);
  });

  it('plans and payment detail', async () => {
    await ctx.http().put(api('/admin/settings/payments_enabled')).set(admin.auth).send({ value: true }).expect(200);
    const plans = await ctx.http().get(api('/plans')).set(worker.auth).expect(200);
    expect(plans.body.map((p: { code: string }) => p.code)).toEqual(['monthly', 'yearly']);
    await ctx.http().get(api('/admin/plans')).set(ops.auth).expect(200);
    const created = await ctx.http().post(api('/admin/plans')).set(admin.auth).send({ code: 'quarterly', nameEn: 'Quarterly', nameHi: 'तिमाही', pricePaise: 6900, durationDays: 90 }).expect(201);
    await ctx.http().patch(api(`/admin/plans/${created.body.id}`)).set(admin.auth).send({ isActive: false }).expect(200);
    const order = await ctx.http().post(api('/payments/orders')).set(worker.auth).send({ planId: plans.body[0].id }).expect(201);
    const [p] = await ctx.db.query(`SELECT id FROM payments WHERE razorpay_order_id = $1`, [order.body.orderId]);
    const detail = await ctx.http().get(api(`/admin/payments/${p.id}`)).set(ops.auth).expect(200);
    expect(detail.body.events[0].type).toBe('order_created');
  });
});
