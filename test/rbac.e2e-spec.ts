import { ageLead, api, createTestApp, ids, loginAs, onboardWorker, Session, staff, superAdmin, TestContext } from './helpers';

/**
 * Who can do what, and nobody can touch someone else's data.
 */
describe('Roles & data isolation (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;
  let customerA: Session;
  let customerB: Session;
  let workerA: Session;
  let workerB: Session;
  let leadA: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
    customerA = await loginAs(ctx, 'customer', 'Customer A');
    customerB = await loginAs(ctx, 'customer', 'Customer B');
    workerA = await onboardWorker(ctx, { name: 'Worker A', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    workerB = await onboardWorker(ctx, { name: 'Worker B', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    const res = await ctx.http().post(api(`/workers/${workerA.userId}/reveal`)).set(customerA.auth).send({ skillId: ref.plumberId }).expect(200);
    leadA = res.body.leadId;
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('role checks', () => {
    it.each([
      ['get', '/admin/users'],
      ['get', '/admin/settings'],
      ['get', '/admin/analytics/overview'],
      ['get', '/admin/leads'],
      ['get', '/admin/audit-log'],
      ['post', '/admin/categories'],
    ])('a customer gets 403 on %s %s', async (method, path) => {
      const res = await (ctx.http() as never as Record<string, (p: string) => import('supertest').Test>)[method](api(path)).set(customerA.auth).send({});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it('a customer cannot use worker routes, a worker cannot use customer routes', async () => {
      await ctx.http().get(api('/workers/me/profile')).set(customerA.auth).expect(403);
      await ctx.http().post(api(`/workers/${workerB.userId}/reveal`)).set(workerA.auth).send({ skillId: ref.plumberId }).expect(403);
      await ctx.http().get(api('/leads/mine')).set(workerA.auth).expect(403);
    });

    it('an analyst can read analytics but cannot change settings or see the audit log', async () => {
      const analyst = await staff(ctx, ['analyst']);
      await ctx.http().get(api('/admin/analytics/overview')).set(analyst.auth).expect(200);
      await ctx.http().put(api('/admin/settings/reveal_daily_limit')).set(analyst.auth).send({ value: 30 }).expect(403);
      await ctx.http().get(api('/admin/audit-log')).set(analyst.auth).expect(403);
    });

    it('ops can change ordinary settings but not the payments switch', async () => {
      const ops = await staff(ctx, ['ops_admin']);
      await ctx.http().put(api('/admin/settings/reveal_daily_limit')).set(ops.auth).send({ value: 25 }).expect(200);
      const res = await ctx.http().put(api('/admin/settings/payments_enabled')).set(ops.auth).send({ value: true }).expect(403);
      expect(res.body.code).toBe('FORBIDDEN');
      await ctx.http().put(api('/admin/settings/payments_mode')).set(ops.auth).send({ value: 'live' }).expect(403);
    });

    it('settings values are type-checked', async () => {
      const admin = await superAdmin(ctx);
      await ctx.http().put(api('/admin/settings/reveal_daily_limit')).set(admin.auth).send({ value: 'lots' }).expect(400);
      await ctx.http().put(api('/admin/settings/not_a_setting')).set(admin.auth).send({ value: 1 }).expect(404);
    });

    it('only super_admin grants staff roles, and changes are audit-logged', async () => {
      const ops = await staff(ctx, ['ops_admin']);
      await ctx.http().put(api(`/admin/users/${customerB.userId}/roles`)).set(ops.auth).send({ roles: ['ops_admin'] }).expect(403);
      const admin = await superAdmin(ctx);
      const log = await ctx.http().get(api('/admin/audit-log')).set(admin.auth).expect(200);
      expect(log.body.items.some((e: { action: string }) => e.action === 'user.roles')).toBe(true);
    });

    it('admin user lists mask phone numbers; opening a record is audit-logged', async () => {
      const ops = await staff(ctx, ['ops_admin']);
      const list = await ctx.http().get(api('/admin/users')).query({ role: 'worker' }).set(ops.auth).expect(200);
      expect(JSON.stringify(list.body)).not.toContain(workerA.phone);
      expect(list.body.items[0].phone).toMatch(/XXXX$/);
      await ctx.http().get(api(`/admin/users/${workerA.userId}`)).set(ops.auth).expect(200);
      const [row] = await ctx.db.query(`SELECT count(*)::int AS n FROM admin_audit_log WHERE action = 'user.view' AND target_id = $1`, [workerA.userId]);
      expect(row.n).toBe(1);
    });
  });

  describe('ownership: you can only act on your own records', () => {
    it("customer B cannot set the outcome of customer A's lead", async () => {
      const res = await ctx.http().post(api(`/leads/${leadA}/outcome`)).set(customerB.auth).send({ outcome: 'hired' }).expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it("customer B cannot review customer A's lead", async () => {
      await ctx.http().post(api(`/leads/${leadA}/outcome`)).set(customerA.auth).send({ outcome: 'hired' }).expect(200);
      await ageLead(ctx, leadA);
      await ctx.http().post(api(`/leads/${leadA}/review`)).set(customerB.auth).send({ stars: 1 }).expect(404);
    });

    it("worker B cannot confirm worker A's lead", async () => {
      await ctx.http().post(api(`/leads/${leadA}/confirm`)).set(workerB.auth).send({ didJob: true }).expect(404);
    });

    it("worker B cannot reply to a review about worker A", async () => {
      const review = await ctx.http().post(api(`/leads/${leadA}/review`)).set(customerA.auth).send({ stars: 4 }).expect(201);
      await ctx.http().post(api(`/reviews/${review.body.id}/reply`)).set(workerB.auth).send({ text: 'not mine' }).expect(404);
    });

    it("workers only see their own leads, customers only their own contacts", async () => {
      const b = await ctx.http().get(api('/workers/me/leads')).set(workerB.auth).expect(200);
      expect(b.body.items.map((l: { id: string }) => l.id)).not.toContain(leadA);
      const cb = await ctx.http().get(api('/leads/mine')).set(customerB.auth).expect(200);
      expect(cb.body.items).toHaveLength(0);
    });

    it('a user id in the body is ignored — identity always comes from the token', async () => {
      const res = await ctx.http().patch(api('/me')).set(customerB.auth).send({ name: 'Hacker', id: customerA.userId }).expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });
});
