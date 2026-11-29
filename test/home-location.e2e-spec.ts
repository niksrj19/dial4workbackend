import { api, createTestApp, ids, loginAs, superAdmin, TestContext } from './helpers';

/** Saved search city on the account, worker skill changes after signup, home "top 10" per city. */
describe('Home location and top skills (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  const cityOf = async (nameEn: string) => (await ctx.db.query(`SELECT id, state_id AS "stateId" FROM cities WHERE name_en = $1`, [nameEn]))[0];

  it('a user saves, changes and clears their city; the state comes from the city', async () => {
    const customer = await loginAs(ctx, 'customer');
    const jaipur = await cityOf('Jaipur');
    const me = (await ctx.http().patch(api('/me')).set(customer.auth).send({ cityId: jaipur.id }).expect(200)).body;
    expect(me).toMatchObject({ cityId: jaipur.id, stateId: jaipur.stateId });
    expect((await ctx.http().get(api('/me')).set(customer.auth).expect(200)).body.cityId).toBe(jaipur.id);

    const bad = await ctx.http().patch(api('/me')).set(customer.auth).send({ cityId: 999999 }).expect(400);
    expect(bad.body.code).toBe('UNKNOWN_CITY');

    const cleared = (await ctx.http().patch(api('/me')).set(customer.auth).send({ cityId: null }).expect(200)).body;
    expect(cleared).toMatchObject({ cityId: null, stateId: null });
  });

  it('a switched-off city cannot be chosen', async () => {
    const customer = await loginAs(ctx, 'customer');
    const admin = await superAdmin(ctx);
    const jaipur = await cityOf('Jaipur');
    await ctx.http().patch(api(`/admin/locations/cities/${jaipur.id}`)).set(admin.auth).send({ isActive: false }).expect(200);
    await ctx.http().patch(api('/me')).set(customer.auth).send({ cityId: jaipur.id }).expect(400);
    await ctx.http().patch(api(`/admin/locations/cities/${jaipur.id}`)).set(admin.auth).send({ isActive: true }).expect(200);
  });

  it('a worker can change their kinds of work after signup (1 to 10)', async () => {
    const worker = await loginAs(ctx, 'worker');
    await ctx.http().put(api('/workers/me/skills')).set(worker.auth).send({ skillIds: [ref.plumberId] }).expect(200);
    const changed = (await ctx.http().put(api('/workers/me/skills')).set(worker.auth).send({ skillIds: [ref.painterId, ref.plumberId] }).expect(200)).body;
    expect(changed.skills.map((s: { id: number }) => s.id).sort()).toEqual([ref.plumberId, ref.painterId].sort());
    await ctx.http().put(api('/workers/me/skills')).set(worker.auth).send({ skillIds: [] }).expect(400);
    await ctx.http().put(api('/workers/me/skills')).set(worker.auth).send({ skillIds: Array.from({ length: 11 }, (_, i) => i + 1) }).expect(400);
  });

  it('top skills follow demand in that city, are cached for the day, and refresh on catalog changes', async () => {
    const jaipur = await cityOf('Jaipur');
    const ajmer = await cityOf('Ajmer');
    // Jaipur wants painters, Ajmer wants plumbers
    await ctx.db.query(
      `INSERT INTO daily_metrics (date, city_id, skill_id, searches, reveals, hires)
       VALUES (current_date - 2, $1, $3, 50, 10, 2), (current_date - 2, $2, $4, 40, 8, 1)
       ON CONFLICT DO NOTHING`,
      [jaipur.id, ajmer.id, ref.painterId, ref.plumberId],
    );

    const top = (await ctx.http().get(api(`/categories/top?cityId=${jaipur.id}`)).expect(200)).body;
    expect(top.length).toBeGreaterThan(0);
    expect(top.length).toBeLessThanOrEqual(10);
    expect(top[0]).toMatchObject({ skillId: ref.painterId, categoryEn: expect.any(String) });
    const ajmerTop = (await ctx.http().get(api(`/categories/top?cityId=${ajmer.id}`)).expect(200)).body;
    expect(ajmerTop[0].skillId).toBe(ref.plumberId);

    // cached: new demand does not move the list until the day is over…
    await ctx.db.query(`UPDATE daily_metrics SET searches = 0, reveals = 0, hires = 0 WHERE city_id = $1`, [jaipur.id]);
    await ctx.db.query(
      `INSERT INTO daily_metrics (date, city_id, skill_id, searches, reveals, hires) VALUES (current_date - 3, $1, $2, 500, 100, 50) ON CONFLICT DO NOTHING`,
      [jaipur.id, ref.plumberId],
    );
    expect((await ctx.http().get(api(`/categories/top?cityId=${jaipur.id}`)).expect(200)).body[0].skillId).toBe(ref.painterId);

    // …but a catalog change (admin) clears it straight away
    const admin = await superAdmin(ctx);
    await ctx.http().post(api('/admin/categories')).set(admin.auth).send({ slug: 'top-test', nameEn: 'Top test', nameHi: 'टॉप टेस्ट' }).expect(201);
    expect((await ctx.http().get(api(`/categories/top?cityId=${jaipur.id}`)).expect(200)).body[0].skillId).toBe(ref.plumberId);
  });

  it('without a city it ranks across all cities', async () => {
    const all = (await ctx.http().get(api('/categories/top')).expect(200)).body;
    expect(all.length).toBeGreaterThan(0);
  });
});
