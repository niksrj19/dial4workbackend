import { generateDemo } from '../src/database/seeds/demo-data';
import { api, createTestApp, ids, loginAs, onboardWorker, Session, staff, TestContext } from './helpers';

describe('Admin analytics insights (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;
  let ops: Session;
  let analyst: Session;
  let worker: Session;
  let customer: Session;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
    ops = await staff(ctx, ['ops_admin']);
    analyst = await staff(ctx, ['analyst']);

    // Real activity through the public API: one plumber in Vaishali Nagar, nobody for painting.
    worker = await onboardWorker(ctx, { name: 'Ramesh Plumber', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    customer = await loginAs(ctx, 'customer', 'Sunita');
    for (let i = 0; i < 3; i++) {
      await ctx.http().get(api(`/search/workers?skillId=${ref.plumberId}&areaId=${ref.vaishaliId}`)).set(customer.auth).expect(200);
    }
    await ctx.http().get(api(`/search/workers?skillId=${ref.painterId}&areaId=${ref.vaishaliId}`)).set(customer.auth).expect(200); // zero results
    await ctx.http().get(api(`/search/workers?q=cctv&cityId=${ref.ajmerCityId}`)).set(customer.auth).expect(200); // unmet term
    await ctx.http().post(api('/events')).set(customer.auth).send({ events: [{ name: 'worker_profile_viewed', workerId: worker.userId, skillId: ref.plumberId }] }).expect(202);
    await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(customer.auth).send({ skillId: ref.plumberId, areaId: ref.vaishaliId }).expect(200);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  const get = (path: string, s: Session = ops) => ctx.http().get(api(`/admin/analytics/${path}`)).set(s.auth);

  it('summary shows today\'s activity immediately (no waiting for the hourly job) with a previous-period comparison', async () => {
    const res = await get('summary').expect(200);
    expect(res.body.current).toMatchObject({ searches: 5, zeroResults: 2, reveals: 1, activeCustomers: 1 });
    expect(res.body.current.zeroResultRate).toBe(40);
    expect(res.body.previous).toMatchObject({ searches: 0, reveals: 0 });
    expect(res.body.supply).toMatchObject({ listed: 1, available: 1, noCallsInPeriod: 0 });
    expect(res.body.days).toBe(30);
    expect(new Date(res.body.updatedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it('skills: demand next to supply, including skills nobody has searched yet; categories add up', async () => {
    const res = await get('skills').expect(200);
    const plumber = res.body.items.find((s: { skillId: number }) => s.skillId === ref.plumberId);
    const painter = res.body.items.find((s: { skillId: number }) => s.skillId === ref.painterId);
    expect(plumber).toMatchObject({ nameEn: 'Plumber', categoryEn: 'Plumbing', searches: 3, reveals: 1, workers: 1, demandPerWorker: 3 });
    expect(painter).toMatchObject({ searches: 1, zeroResults: 1, workers: 0, zeroResultRate: 100 });
    expect(res.body.items).toHaveLength(9); // every active skill
    expect(res.body.items[0].searches).toBeGreaterThanOrEqual(res.body.items[1].searches);
    expect(res.body.categories.find((c: { nameEn: string }) => c.nameEn === 'Plumbing').searches).toBe(3);
  });

  it('top workers: the plumber got the call; full phone for ops, masked for analysts', async () => {
    const full = await get('top-workers').expect(200);
    expect(full.body.items[0]).toMatchObject({ workerId: worker.userId, name: 'Ramesh Plumber', reveals: 1, profileViews: 1, impressions: 3, areaEn: 'Vaishali Nagar', cityEn: 'Ajmer' });
    expect(full.body.items[0].phone).toBe(worker.phone.startsWith('+') ? worker.phone : `+91${worker.phone.slice(-10)}`);
    expect(full.body.items[0].viewToCallRate).toBe(100);

    const masked = await get('top-workers', analyst).expect(200);
    expect(masked.body.items[0].phone).toMatch(/^•+\d{4}$/);
  });

  it('areas, area demand, cities and peak hours', async () => {
    const areas = await get(`areas?cityId=${ref.ajmerCityId}`).expect(200);
    expect(areas.body.items[0]).toMatchObject({ nameEn: 'Vaishali Nagar', searches: 4, reveals: 1, workers: 1, topSkillEn: 'Plumber' });

    const demand = await get('area-demand').expect(200);
    const painting = demand.body.items.find((x: { skillId: number }) => x.skillId === ref.painterId);
    expect(painting).toMatchObject({ areaEn: 'Vaishali Nagar', skillEn: 'Painter', searches: 1, workersListed: 0, gapScore: 1 });

    const cities = await get('cities').expect(200);
    expect(cities.body.items[0]).toMatchObject({ nameEn: 'Ajmer', searches: 5, reveals: 1, workers: 1 });

    const hours = await get('peak-hours').expect(200);
    expect(hours.body.items).toHaveLength(24);
    expect(hours.body.items.reduce((s: number, h: { searches: number }) => s + h.searches, 0)).toBe(5);

    const terms = await get('search-terms?zeroOnly=true').expect(200);
    expect(terms.body.items.map((t: { term: string }) => t.term)).toContain('cctv');
  });

  it('trend returns one row per day with zeros filled in', async () => {
    const res = await get('trend?from=2026-01-01&to=2026-01-07').expect(200);
    expect(res.body.items).toHaveLength(7);
    expect(res.body.items[0]).toEqual({ date: '2026-01-01', searches: 0, reveals: 0, hires: 0, signups: 0 });
  });

  it('only staff can read analytics', async () => {
    for (const path of ['summary', 'skills', 'top-workers', 'cities', 'areas', 'peak-hours', 'trend']) {
      await get(path, customer).expect(403);
      await get(path, worker).expect(403);
    }
    await ctx.http().get(api('/admin/analytics/summary')).expect(401);
  });

  it('demo data generator builds a realistic month the dashboard can show', async () => {
    const r = await generateDemo(ctx.db, 7);
    expect(r.workers).toBe(70);
    expect(r.leads).toBeGreaterThan(20);
    const skills = await get('skills?from=2000-01-01').expect(200);
    const shares = skills.body.categories.reduce((s: number, c: { share: number }) => s + c.share, 0);
    expect(Math.round(shares)).toBe(100);
    const top = await get('top-workers?sort=hires&limit=3').expect(200);
    expect(top.body.items).toHaveLength(3);
    expect(top.body.items[0].hires).toBeGreaterThanOrEqual(top.body.items[1].hires);
  });
});
