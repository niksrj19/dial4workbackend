import { ageLead, api, createTestApp, ids, loginAs, onboardWorker, Session, staff, TestContext } from './helpers';

describe('Marketplace flow (e2e): onboarding → search → reveal → rating', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('worker onboarding', () => {
    it('shows a checklist and only lists the worker once every step is done', async () => {
      const w = await loginAs(ctx, 'worker', 'Ramesh Kumar');
      const start = await ctx.http().get(api('/workers/me/profile')).set(w.auth).expect(200);
      expect(start.body.readyToList).toBe(false);
      expect(start.body.checklist).toMatchObject({ phoneVerified: true, hasName: true, hasSkills: false, agreementAccepted: false });

      await ctx.http().put(api('/workers/me/skills')).set(w.auth).send({ skillIds: [ref.plumberId] }).expect(200);
      const prof = await ctx.http().put(api('/workers/me/profile')).set(w.auth).send({ experienceBand: '5-10', areaId: ref.vaishaliId }).expect(200);
      expect(prof.body).toMatchObject({ areaId: ref.vaishaliId, cityId: ref.ajmerCityId, isListed: false });

      await ctx.http().post(api(`/agreements/${ref.agreementId}/accept`)).set(w.auth).expect(201);
      let p = await ctx.http().get(api('/workers/me/profile')).set(w.auth).expect(200);
      expect(p.body.isListed).toBe(false); // still missing phone-display consent

      await ctx.http().put(api('/me/consents')).set(w.auth).send({ consents: [{ purpose: 'show_phone', granted: true }] }).expect(200);
      p = await ctx.http().get(api('/workers/me/profile')).set(w.auth).expect(200);
      expect(p.body).toMatchObject({ isListed: true, readyToList: true });
    });

    it('rejects unknown skills and areas', async () => {
      const w = await loginAs(ctx, 'worker', 'Test');
      expect((await ctx.http().put(api('/workers/me/skills')).set(w.auth).send({ skillIds: [99999] }).expect(400)).body.code).toBe('UNKNOWN_SKILL');
      expect((await ctx.http().put(api('/workers/me/profile')).set(w.auth).send({ areaId: 99999 }).expect(400)).body.code).toBe('UNKNOWN_AREA');
    });

    it('stores proof of what text was accepted', async () => {
      const w = await onboardWorker(ctx, { name: 'Proof', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      const [row] = await ctx.db.query(
        `SELECT aa.content_hash = a.content_hash AS same FROM agreement_acceptances aa JOIN agreements a ON a.id = aa.agreement_id WHERE aa.user_id = $1`,
        [w.userId],
      );
      expect(row.same).toBe(true);
    });
  });

  describe('search, reveal, outcome, review', () => {
    let worker: Session;
    let customer: Session;
    let leadId: string;

    beforeAll(async () => {
      worker = await onboardWorker(ctx, { name: 'Mahesh Saini', skillIds: [ref.plumberId, ref.painterId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      customer = await loginAs(ctx, 'customer', 'Suresh Agarwal');
    });

    it('finds the worker by skill + city and by Hindi free text, without login', async () => {
      const byCity = await ctx.http().get(api('/search/workers')).query({ skillId: ref.plumberId, cityId: ref.ajmerCityId }).expect(200);
      const hit = byCity.body.items.find((i: { id: string }) => i.id === worker.userId);
      expect(hit).toMatchObject({ name: 'Mahesh Saini', areaEn: 'Vaishali Nagar', areaHi: 'वैशाली नगर' });
      expect(hit).not.toHaveProperty('phone');

      const byText = await ctx.http().get(api('/search/workers')).query({ q: 'नल', areaId: ref.vaishaliId }).expect(200);
      expect(byText.body.skill.nameEn).toBe('Plumber');
      expect(byText.body.items.map((i: { id: string }) => i.id)).toContain(worker.userId);
      expect(byText.body.items[0].distanceKm).toBe(0);
    });

    it('public profile never includes the phone number', async () => {
      const res = await ctx.http().get(api(`/workers/${worker.userId}`)).expect(200);
      expect(res.body.name).toBe('Mahesh Saini');
      expect(JSON.stringify(res.body)).not.toContain(worker.phone);
    });

    it('reveal requires a logged-in customer', async () => {
      await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).send({ skillId: ref.plumberId }).expect(401);
      await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(worker.auth).send({ skillId: ref.plumberId }).expect(403);
    });

    it('reveals the number and creates a lead; a second tap within 24h reuses it', async () => {
      const first = await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(customer.auth).send({ skillId: ref.plumberId, areaId: ref.vaishaliId }).expect(200);
      expect(first.body).toMatchObject({ phone: `+91${worker.phone}`, workerName: 'Mahesh Saini', reused: false });
      leadId = first.body.leadId;

      const again = await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(customer.auth).send({ skillId: ref.plumberId }).expect(200);
      expect(again.body).toMatchObject({ leadId, reused: true });
    });

    it('the worker sees the lead with the customer name but not the customer phone', async () => {
      const res = await ctx.http().get(api('/workers/me/leads')).set(worker.auth).expect(200);
      expect(res.body.items[0]).toMatchObject({ id: leadId, customerName: 'Suresh Agarwal', areaEn: 'Vaishali Nagar' });
      expect(JSON.stringify(res.body)).not.toContain(customer.phone);
    });

    it('refuses a review before the customer says they hired', async () => {
      await ageLead(ctx, leadId);
      const res = await ctx.http().post(api(`/leads/${leadId}/review`)).set(customer.auth).send({ stars: 5 }).expect(400);
      expect(res.body.code).toBe('REVIEW_NEEDS_HIRE');
    });

    it('refuses a review inside the first 24 hours', async () => {
      await ctx.http().post(api(`/leads/${leadId}/outcome`)).set(customer.auth).send({ outcome: 'hired' }).expect(200);
      await ageLead(ctx, leadId, 2);
      const res = await ctx.http().post(api(`/leads/${leadId}/review`)).set(customer.auth).send({ stars: 5 }).expect(400);
      expect(res.body.code).toBe('REVIEW_WINDOW');
    });

    it('accepts one review in the window; a second one is refused', async () => {
      await ageLead(ctx, leadId, 26);
      const res = await ctx.http().post(api(`/leads/${leadId}/review`)).set(customer.auth).send({ stars: 5, tags: ['on_time', 'good_work'], comment: 'बहुत अच्छा काम' }).expect(201);
      expect(res.body).toMatchObject({ stars: 5, isVerified: false });
      const dup = await ctx.http().post(api(`/leads/${leadId}/review`)).set(customer.auth).send({ stars: 4 }).expect(409);
      expect(dup.body.code).toBe('REVIEW_EXISTS');
    });

    it('worker confirmation turns the review into a verified job and updates search', async () => {
      await ctx.http().post(api(`/leads/${leadId}/confirm`)).set(worker.auth).send({ didJob: true }).expect(200);
      const [review] = await ctx.db.query(`SELECT is_verified, weight FROM reviews WHERE lead_id = $1`, [leadId]);
      expect(review).toMatchObject({ is_verified: true, weight: '1.00' });

      const search = await ctx.http().get(api('/search/workers')).query({ skillId: ref.plumberId, cityId: ref.ajmerCityId }).expect(200);
      const hit = search.body.items.find((i: { id: string }) => i.id === worker.userId);
      expect(hit).toMatchObject({ avgRating: 5, reviewCount: 1, verifiedJobs: 1 });
    });

    it('lists reviews publicly with a star breakdown and lets the worker reply once', async () => {
      const list = await ctx.http().get(api(`/workers/${worker.userId}/reviews`)).expect(200);
      expect(list.body.summary).toMatchObject({ total: 1, s5: 1 });
      const reviewId = list.body.items[0].id;
      expect(list.body.items[0].customerFirstName).toBe('Suresh');

      await ctx.http().post(api(`/reviews/${reviewId}/reply`)).set(worker.auth).send({ text: 'धन्यवाद!' }).expect(201);
      const again = await ctx.http().post(api(`/reviews/${reviewId}/reply`)).set(worker.auth).send({ text: 'again' }).expect(409);
      expect(again.body.code).toBe('REVIEW_REPLY_EXISTS');
    });

    it('a reported review can be hidden by ops, which removes it from the rating', async () => {
      const list = await ctx.http().get(api(`/workers/${worker.userId}/reviews`)).expect(200);
      const reviewId = list.body.items[0].id;
      await ctx.http().post(api(`/reviews/${reviewId}/report`)).set(worker.auth).send({ reason: 'Customer never hired me' }).expect(201);
      const dup = await ctx.http().post(api(`/reviews/${reviewId}/report`)).set(worker.auth).send({ reason: 'again please' }).expect(409);
      expect(dup.body.code).toBe('ALREADY_REPORTED');

      const ops = await staff(ctx, ['ops_admin']);
      const queue = await ctx.http().get(api('/admin/reviews/reports')).set(ops.auth).expect(200);
      const report = queue.body.items.find((r: { reviewId: string }) => r.reviewId === reviewId);
      await ctx.http().post(api(`/admin/reviews/reports/${report.id}/resolve`)).set(ops.auth).send({ action: 'hide' }).expect(201);

      const after = await ctx.http().get(api(`/workers/${worker.userId}/reviews`)).expect(200);
      expect(after.body.summary.total).toBe(0);
      const search = await ctx.http().get(api('/search/workers')).query({ skillId: ref.plumberId, cityId: ref.ajmerCityId }).expect(200);
      expect(search.body.items.find((i: { id: string }) => i.id === worker.userId).reviewCount).toBe(0);

      const [audit] = await ctx.db.query(`SELECT action FROM admin_audit_log WHERE target_id = $1`, [reviewId]);
      expect(audit.action).toBe('review.hide');
    });

    it('customer contacts list shows the lead', async () => {
      const res = await ctx.http().get(api('/leads/mine')).set(customer.auth).expect(200);
      expect(res.body.items[0]).toMatchObject({ id: leadId, workerName: 'Mahesh Saini', outcome: 'hired' });
    });

    it('one rating per worker every 30 days: another contact with the same worker shows no "Rate now"', async () => {
      const w2 = await onboardWorker(ctx, { name: 'Twice Contacted', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      const c2 = await loginAs(ctx, 'customer', 'Repeat Customer');
      const reveal = async () => (await ctx.http().post(api(`/workers/${w2.userId}/reveal`)).set(c2.auth).send({ skillId: ref.plumberId }).expect(200)).body.leadId as string;
      const hire = async (id: string) => {
        await ctx.http().post(api(`/leads/${id}/outcome`)).set(c2.auth).send({ outcome: 'hired' }).expect(200);
        await ageLead(ctx, id, 26);
      };
      const first = await reveal();
      await hire(first);
      await ctx.http().post(api(`/leads/${first}/review`)).set(c2.auth).send({ stars: 5 }).expect(201);
      const second = await reveal(); // first is >24h old, so this is a new contact
      expect(second).not.toBe(first);
      await hire(second);

      const list = await ctx.http().get(api('/leads/mine')).set(c2.auth).expect(200);
      expect(list.body.items.find((l: { id: string }) => l.id === second)).toMatchObject({ canReview: false, workerRatedRecently: true, stars: null });
      expect(list.body.items.find((l: { id: string }) => l.id === first)).toMatchObject({ canReview: false, workerRatedRecently: false, stars: 5 });
      const res = await ctx.http().post(api(`/leads/${second}/review`)).set(c2.auth).send({ stars: 4 }).expect(409);
      expect(res.body.code).toBe('REVIEW_WORKER_RECENT');
    });
  });

  describe('worker controls & safety rules', () => {
    it('availability off hides the worker from search and blocks reveals', async () => {
      const w = await onboardWorker(ctx, { name: 'Available Test', skillIds: [ref.plumberId], areaId: ref.panchsheelId, agreementId: ref.agreementId });
      const c = await loginAs(ctx, 'customer', 'Chetan');
      await ctx.http().patch(api('/workers/me/availability')).set(w.auth).send({ isAvailable: false }).expect(200);

      const search = await ctx.http().get(api('/search/workers')).query({ skillId: ref.plumberId, areaId: ref.panchsheelId }).expect(200);
      expect(search.body.items.map((i: { id: string }) => i.id)).not.toContain(w.userId);
      const res = await ctx.http().post(api(`/workers/${w.userId}/reveal`)).set(c.auth).send({ skillId: ref.plumberId }).expect(409);
      expect(res.body.code).toBe('WORKER_NOT_CONTACTABLE');
    });

    it('completing the profile always makes the worker available, even if they went offline during onboarding', async () => {
      const w = await loginAs(ctx, 'worker', 'Offline Early');
      await ctx.http().put(api('/workers/me/skills')).set(w.auth).send({ skillIds: [ref.plumberId] }).expect(200);
      await ctx.http().patch(api('/workers/me/availability')).set(w.auth).send({ isAvailable: false }).expect(200);
      await ctx.http().put(api('/workers/me/profile')).set(w.auth).send({ experienceBand: '1-3', areaId: ref.panchsheelId }).expect(200);
      await ctx.http().post(api(`/agreements/${ref.agreementId}/accept`)).set(w.auth).expect(201);
      await ctx.http().put(api('/me/consents')).set(w.auth).send({ consents: [{ purpose: 'show_phone', granted: true }] }).expect(200);

      const p = await ctx.http().get(api('/workers/me/profile')).set(w.auth).expect(200);
      expect(p.body).toMatchObject({ isListed: true, isAvailable: true });
      const search = await ctx.http().get(api('/search/workers')).query({ skillId: ref.plumberId, areaId: ref.panchsheelId }).expect(200);
      expect(search.body.items.map((i: { id: string }) => i.id)).toContain(w.userId);

      // Going offline AFTER being listed still works and is kept through later profile edits.
      await ctx.http().patch(api('/workers/me/availability')).set(w.auth).send({ isAvailable: false }).expect(200);
      await ctx.http().put(api('/workers/me/profile')).set(w.auth).send({ experienceBand: '3-5' }).expect(200);
      const after = await ctx.http().get(api('/workers/me/profile')).set(w.auth).expect(200);
      expect(after.body.isAvailable).toBe(false);
    });

    it('withdrawing phone consent removes the worker from search immediately', async () => {
      const w = await onboardWorker(ctx, { name: 'Consent Test', skillIds: [ref.painterId], areaId: ref.panchsheelId, agreementId: ref.agreementId });
      let search = await ctx.http().get(api('/search/workers')).query({ skillId: ref.painterId, areaId: ref.panchsheelId }).expect(200);
      expect(search.body.items.map((i: { id: string }) => i.id)).toContain(w.userId);

      await ctx.http().put(api('/me/consents')).set(w.auth).send({ consents: [{ purpose: 'show_phone', granted: false }] }).expect(200);
      search = await ctx.http().get(api('/search/workers')).query({ skillId: ref.painterId, areaId: ref.panchsheelId }).expect(200);
      expect(search.body.items.map((i: { id: string }) => i.id)).not.toContain(w.userId);
    });

    it('enforces the daily reveal limit per customer', async () => {
      await ctx.db.query(`UPDATE app_settings SET value = '2' WHERE key = 'reveal_daily_limit'`);
      ctx.settings.invalidate();
      const c = await loginAs(ctx, 'customer', 'Limit');
      const workers = await Promise.all(
        [1, 2, 3].map((i) => onboardWorker(ctx, { name: `Limit W${i}`, skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId })),
      );
      await ctx.http().post(api(`/workers/${workers[0].userId}/reveal`)).set(c.auth).send({ skillId: ref.plumberId }).expect(200);
      await ctx.http().post(api(`/workers/${workers[1].userId}/reveal`)).set(c.auth).send({ skillId: ref.plumberId }).expect(200);
      const res = await ctx.http().post(api(`/workers/${workers[2].userId}/reveal`)).set(c.auth).send({ skillId: ref.plumberId }).expect(429);
      expect(res.body.code).toBe('REVEAL_LIMIT');
      await ctx.db.query(`UPDATE app_settings SET value = '20' WHERE key = 'reveal_daily_limit'`);
      ctx.settings.invalidate();
    });

    it('a worker who is also a customer cannot reveal themself', async () => {
      const w = await onboardWorker(ctx, { name: 'Self', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      await ctx.http().post(api('/me/roles')).set(w.auth).send({ role: 'customer' }).expect(201);
      const fresh = await ctx.http().post(api('/auth/refresh')).send({ refreshToken: w.refreshToken }).expect(200);
      const res = await ctx.http()
        .post(api(`/workers/${w.userId}/reveal`))
        .set({ Authorization: `Bearer ${fresh.body.tokens.accessToken}` })
        .send({ skillId: ref.plumberId })
        .expect(400);
      expect(res.body.code).toBe('CANNOT_CONTACT_SELF');
    });

    it('suspending a worker logs them out and removes them from search', async () => {
      const w = await onboardWorker(ctx, { name: 'Suspend Me', skillIds: [ref.painterId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      const ops = await staff(ctx, ['ops_admin']);
      await ctx.http().patch(api(`/admin/users/${w.userId}/status`)).set(ops.auth).send({ status: 'suspended', reason: 'fraud' }).expect(200);

      await ctx.http().post(api('/auth/refresh')).send({ refreshToken: w.refreshToken }).expect(401);
      const search = await ctx.http().get(api('/search/workers')).query({ skillId: ref.painterId, cityId: ref.ajmerCityId }).expect(200);
      expect(search.body.items.map((i: { id: string }) => i.id)).not.toContain(w.userId);
    });

    it('follow-up job creates "Did you hire?" notifications for both sides', async () => {
      const w = await onboardWorker(ctx, { name: 'Follow Up', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
      const c = await loginAs(ctx, 'customer', 'Neeraj');
      const lead = await ctx.http().post(api(`/workers/${w.userId}/reveal`)).set(c.auth).send({ skillId: ref.plumberId }).expect(200);

      const { LeadsService } = await import('../src/modules/leads/leads.service');
      await ageLead(ctx, lead.body.leadId, 25); // the follow-up waits until ratings open (24h)
      await ctx.app.get(LeadsService).sendFollowup(lead.body.leadId);

      const cn = await ctx.http().get(api('/me/notifications')).set(c.auth).expect(200);
      expect(cn.body.items[0]).toMatchObject({ type: 'lead_followup_customer', titleHi: 'क्या आपने Follow Up से काम करवाया?' });
      const wn = await ctx.http().get(api('/me/notifications')).set(w.auth).expect(200);
      expect(wn.body.items.some((n: { type: string }) => n.type === 'lead_followup_worker')).toBe(true);
      await ctx.http().post(api(`/me/notifications/${cn.body.items[0].id}/read`)).set(c.auth).expect(201);
      // Someone else cannot mark it
      await ctx.http().post(api(`/me/notifications/${cn.body.items[0].id}/read`)).set(w.auth).expect(404);
    });
  });
});
