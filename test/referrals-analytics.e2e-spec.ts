import { api, createTestApp, ids, loginAs, loginWithPhone, onboardWorker, Session, staff, TestContext } from './helpers';

describe('Referrals & analytics (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;
  let ops: Session;
  let analyst: Session;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
    ops = await staff(ctx, ['ops_admin']);
    analyst = await staff(ctx, ['analyst']);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('referrals', () => {
    let referrer: Session;
    let code: string;

    it('every worker gets one personal code with a share link and text', async () => {
      referrer = await onboardWorker(ctx, { name: 'Ramesh Kumar', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      const res = await ctx.http().get(api('/workers/me/referral')).set(referrer.auth).expect(200);
      expect(res.body.code).toMatch(/^RAMESH[A-Z2-9]{3}$/);
      expect(res.body.shareUrl).toBe(`https://app.example.test/join?ref=${res.body.code}`);
      expect(res.body.shareText.hi).toContain(res.body.code);
      expect(res.body).toMatchObject({ joined: 0, listed: 0 });
      code = res.body.code;

      const again = await ctx.http().get(api('/workers/me/referral')).set(referrer.auth).expect(200);
      expect(again.body.code).toBe(code);
    });

    it('a new worker applies the code (case-insensitive); it counts as "listed" once they finish onboarding', async () => {
      const newbie = await loginAs(ctx, 'worker', 'Mahesh');
      const applied = await ctx.http().post(api('/me/referral')).set(newbie.auth).send({ code: code.toLowerCase() }).expect(201);
      expect(applied.body).toMatchObject({ channel: 'friend', code, selfReported: false });

      let stats = await ctx.http().get(api('/workers/me/referral')).set(referrer.auth).expect(200);
      expect(stats.body).toMatchObject({ joined: 1, listed: 0 });

      // finish onboarding → referral qualifies
      await ctx.http().put(api('/workers/me/skills')).set(newbie.auth).send({ skillIds: [ref.painterId] }).expect(200);
      await ctx.http().put(api('/workers/me/profile')).set(newbie.auth).send({ experienceBand: '1-3', areaId: ref.vaishaliId }).expect(200);
      await ctx.http().post(api(`/agreements/${ref.agreementId}/accept`)).set(newbie.auth).expect(201);
      await ctx.http().put(api('/me/consents')).set(newbie.auth).send({ consents: [{ purpose: 'show_phone', granted: true }] }).expect(200);

      stats = await ctx.http().get(api('/workers/me/referral')).set(referrer.auth).expect(200);
      expect(stats.body).toMatchObject({ joined: 1, listed: 1 });
    });

    it('a referral can be recorded only once per person', async () => {
      const u = await loginWithPhone(ctx);
      await ctx.http().post(api('/me/referral')).set(u.auth).send({ channel: 'poster' }).expect(201);
      const res = await ctx.http().post(api('/me/referral')).set(u.auth).send({ code }).expect(409);
      expect(res.body.code).toBe('ALREADY_REFERRED');
    });

    it('rejects own code, unknown codes, and missing input', async () => {
      const selfRes = await ctx.http().post(api('/me/referral')).set(referrer.auth).send({ code }).expect(400);
      expect(selfRes.body.code).toBe('CANNOT_REFER_SELF');
      const u = await loginWithPhone(ctx);
      expect((await ctx.http().post(api('/me/referral')).set(u.auth).send({ code: 'NOPE123' }).expect(400)).body.code).toBe('REFERRAL_CODE_INVALID');
      await ctx.http().post(api('/me/referral')).set(u.auth).send({}).expect(400);
    });

    it('closes the window 7 days after sign-up', async () => {
      const u = await loginWithPhone(ctx);
      await ctx.db.query(`UPDATE users SET created_at = now() - interval '8 days' WHERE id = $1`, [u.userId]);
      const res = await ctx.http().post(api('/me/referral')).set(u.auth).send({ channel: 'friend' }).expect(400);
      expect(res.body.code).toBe('REFERRAL_WINDOW_CLOSED');
    });

    it('ops creates campaign / field-agent codes; inactive codes stop working', async () => {
      const poster = await ctx.http().post(api('/admin/referral-codes')).set(ops.auth).send({ code: 'ajmer-poster-1', type: 'campaign', channel: 'poster', label: 'Vaishali Nagar market posters' }).expect(201);
      expect(poster.body.code).toBe('AJMER-POSTER-1');
      await ctx.http().post(api('/admin/referral-codes')).set(ops.auth).send({ code: 'AGENT-SUNIL', type: 'agent', channel: 'field_agent', label: 'Sunil (field agent)' }).expect(201);
      const dup = await ctx.http().post(api('/admin/referral-codes')).set(ops.auth).send({ code: 'AJMER-POSTER-1', type: 'campaign', channel: 'poster' }).expect(409);
      expect(dup.body.code).toBe('CODE_TAKEN');

      const w1 = await loginAs(ctx, 'worker', 'Poster Worker');
      await ctx.http().post(api('/me/referral')).set(w1.auth).send({ code: 'AJMER-POSTER-1' }).expect(201);
      const w2 = await loginAs(ctx, 'worker', 'Agent Worker');
      await ctx.http().post(api('/me/referral')).set(w2.auth).send({ code: 'agent-sunil' }).expect(201);

      await ctx.http().patch(api(`/admin/referral-codes/${poster.body.id}`)).set(ops.auth).send({ isActive: false }).expect(200);
      const w3 = await loginAs(ctx, 'worker', 'Late Worker');
      await ctx.http().post(api('/me/referral')).set(w3.auth).send({ code: 'AJMER-POSTER-1' }).expect(400);

      const codes = await ctx.http().get(api('/admin/referral-codes')).set(analyst.auth).expect(200);
      expect(codes.body.total).toBeGreaterThanOrEqual(2);
      expect(codes.body.items.find((c: { code: string }) => c.code === 'AJMER-POSTER-1')).toMatchObject({ signups: 1, isActive: false });
      // paged: one per page
      const page2 = await ctx.http().get(api('/admin/referral-codes?limit=1&offset=1')).set(analyst.auth).expect(200);
      expect(page2.body).toMatchObject({ limit: 1, offset: 1, total: codes.body.total });
      expect(page2.body.items).toHaveLength(1);
    });

    it('acquisition report groups signups by channel and code type, and lists top referrers', async () => {
      const res = await ctx.http().get(api('/admin/analytics/referrals')).set(analyst.auth).expect(200);
      const channel = (name: string) => res.body.byChannel.find((c: { channel: string }) => c.channel === name);
      expect(channel('friend')).toMatchObject({ signups: 1, listedWorkers: 1 });
      expect(channel('poster')).toMatchObject({ signups: 2, selfReported: 1 });
      expect(channel('field_agent')).toMatchObject({ signups: 1 });
      expect(res.body.byCodeType.find((c: { codeType: string }) => c.codeType === 'no_code')).toMatchObject({ signups: 1 });
      expect(res.body.topReferrers[0]).toMatchObject({ name: 'Ramesh Kumar', code, signups: 1, listedWorkers: 1 });
      expect(res.body.workersWithoutAttribution).toBeGreaterThanOrEqual(1);
    });

    it('customers cannot read the acquisition report', async () => {
      const c = await loginAs(ctx, 'customer', 'Curious');
      await ctx.http().get(api('/admin/analytics/referrals')).set(c.auth).expect(403);
    });
  });

  describe('analytics', () => {
    it('accepts batched client events (with or without login) and rejects unknown names', async () => {
      await ctx.http()
        .post(api('/events'))
        .send({ anonId: 'anon-1', lang: 'hi', events: [{ name: 'app_open' }, { name: 'category_tapped', props: { slug: 'plumbing' } }] })
        .expect(202);
      await ctx.http().post(api('/events')).send({ events: [{ name: 'hack_the_planet' }] }).expect(400);
    });

    it('rolls events up into funnel, search terms and area demand', async () => {
      const worker = await onboardWorker(ctx, { name: 'Funnel Worker', skillIds: [ref.plumberId], areaId: ref.panchsheelId, agreementId: ref.agreementId });
      const c = await loginAs(ctx, 'customer', 'Funnel Customer');

      await ctx.http().get(api('/search/workers')).query({ q: 'nal wala', areaId: ref.panchsheelId }).set(c.auth).expect(200);
      await ctx.http().get(api('/search/workers')).query({ q: 'xyzzy', areaId: ref.panchsheelId }).set(c.auth).expect(200); // zero results
      await ctx.http().post(api('/events')).set(c.auth).send({ events: [{ name: 'worker_profile_viewed', workerId: worker.userId, skillId: ref.plumberId }] }).expect(202);
      const lead = await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(c.auth).send({ skillId: ref.plumberId, areaId: ref.panchsheelId }).expect(200);
      await ctx.http().post(api('/events')).set(c.auth).send({ events: [{ name: 'call_tapped', workerId: worker.userId }] }).expect(202);
      await ctx.http().post(api(`/leads/${lead.body.leadId}/outcome`)).set(c.auth).send({ outcome: 'hired' }).expect(200);

      const superAdminSession = await staff(ctx, ['super_admin']);
      await ctx.http().post(api('/admin/analytics/rollup')).set(superAdminSession.auth).send({}).expect(200);
      // Idempotent: running it again must not double the numbers
      await ctx.http().post(api('/admin/analytics/rollup')).set(superAdminSession.auth).send({}).expect(200);

      const funnel = await ctx.http().get(api('/admin/analytics/funnel')).set(analyst.auth).expect(200);
      const step = (n: string) => funnel.body.steps.find((s: { name: string }) => s.name === n).count;
      expect(step('search')).toBeGreaterThanOrEqual(2);
      expect(step('profile_view')).toBe(1);
      expect(step('call_tap')).toBe(1);
      expect(step('hired')).toBe(1);

      const terms = await ctx.http().get(api('/admin/analytics/search-terms')).query({ zeroOnly: true }).set(analyst.auth).expect(200);
      expect(terms.body.items.map((t: { term: string }) => t.term)).toContain('xyzzy');

      const demand = await ctx.http().get(api('/admin/analytics/area-demand')).set(analyst.auth).expect(200);
      const row = demand.body.items.find((d: { areaId: number; skillId: number }) => d.areaId === ref.panchsheelId && d.skillId === ref.plumberId);
      expect(row).toMatchObject({ areaEn: 'Panchsheel Nagar', workersListed: 1 });

      const week = await ctx.http().get(api('/workers/me/stats')).set(worker.auth).expect(200);
      expect(week.body).toMatchObject({ profileViews: 1, reveals: 1 });

      const [stats] = await ctx.db.query(`SELECT impressions, reveals FROM worker_daily_stats WHERE worker_id = $1`, [worker.userId]);
      expect(stats).toMatchObject({ impressions: 1, reveals: 1 });
    });
  });
});
