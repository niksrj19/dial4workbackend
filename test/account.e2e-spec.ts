import { api, createTestApp, ids, loginAs, onboardWorker, TestContext } from './helpers';

describe('Account in one call (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
  }, 60_000);
  afterAll(async () => {
    await ctx.app.close();
  });

  it('needs a login', async () => {
    await ctx.http().get(api('/me/account')).expect(401);
  });

  it('worker: own profile, consents and the work list; no customer lists', async () => {
    const w = await onboardWorker(ctx, { name: 'Account Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    const res = await ctx.http().get(api('/me/account')).set(w.auth).expect(200);
    expect(res.body.me).toMatchObject({ id: w.userId, name: 'Account Worker' });
    expect(res.body.workerProfile.skills.map((s: { id: number }) => s.id)).toEqual([ref.plumberId]);
    expect(res.body.consents.find((c: { purpose: string }) => c.purpose === 'show_phone').granted).toBe(true);
    expect(res.body.categories.length).toBeGreaterThan(0);
    expect(res.body.states).toBeNull();
  });

  it('customer: own data, states and the saved city list; never another person', async () => {
    const c = await loginAs(ctx, 'customer', 'Account Customer');
    await ctx.http().patch(api('/me')).set(c.auth).send({ cityId: ref.ajmerCityId }).expect(200);
    const res = await ctx.http().get(api('/me/account')).set(c.auth).expect(200);
    expect(res.body.me).toMatchObject({ id: c.userId, name: 'Account Customer', cityId: ref.ajmerCityId });
    expect(res.body.workerProfile).toBeNull();
    expect(res.body.categories).toBeNull();
    expect(res.body.states.length).toBeGreaterThan(0);
    expect(res.body.cities.some((x: { id: number }) => x.id === ref.ajmerCityId)).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain('Account Worker');
  });

  it('a worker stuck as not listed with everything done is fixed when the profile is read', async () => {
    const w = await onboardWorker(ctx, { name: 'Stuck Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    // Simulate a missed update: listing switched off and search rows gone while the checklist is complete.
    await ctx.db.query(`UPDATE worker_profiles SET is_listed = false WHERE user_id = $1`, [w.userId]);
    await ctx.db.query(`DELETE FROM worker_search WHERE worker_id = $1`, [w.userId]);
    const res = await ctx.http().get(api('/workers/me/profile')).set(w.auth).expect(200);
    expect(res.body).toMatchObject({ readyToList: true, isListed: true });
    const [{ n }] = await ctx.db.query(`SELECT count(*)::int AS n FROM worker_search WHERE worker_id = $1`, [w.userId]);
    expect(n).toBe(1);
  });
});
