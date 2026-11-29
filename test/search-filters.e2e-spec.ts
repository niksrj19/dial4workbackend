import { api, createTestApp, ids, onboardWorker, TestContext } from './helpers';

/** Search results page: 10 per page, the name filter box, and analytics only for real searches. */
describe('Search: paging and name filter (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;
  const base = () => `/search/workers?skillId=${ref.painterId}&cityId=${ref.ajmerCityId}`;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
    const names = ['Suresh Painter', 'Sunita Colours', 'Mahesh 50%_Off', ...Array.from({ length: 10 }, (_, i) => `Painter ${i + 1}`)];
    for (const name of names) await onboardWorker(ctx, { name, skillIds: [ref.painterId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
  }, 60_000);
  afterAll(async () => {
    await ctx.app.close();
  });

  it('pages 10 at a time', async () => {
    const p1 = (await ctx.http().get(api(`${base()}&limit=10&offset=0`)).expect(200)).body;
    expect(p1.items).toHaveLength(10);
    expect(p1.total).toBeGreaterThanOrEqual(13);
    const p2 = (await ctx.http().get(api(`${base()}&limit=10&offset=10`)).expect(200)).body;
    expect(p2.items.length).toBeGreaterThanOrEqual(3);
    const overlap = p2.items.filter((w: { id: string }) => p1.items.some((x: { id: string }) => x.id === w.id));
    expect(overlap).toHaveLength(0);
  });

  it('finds workers by part of their name, any case', async () => {
    const res = (await ctx.http().get(api(`${base()}&name=SU&limit=10`)).expect(200)).body;
    expect(res.items.map((w: { name: string }) => w.name).sort()).toEqual(['Sunita Colours', 'Suresh Painter']);
    expect(res.total).toBe(2);
  });

  it('treats % and _ in the name box as plain text', async () => {
    const pct = (await ctx.http().get(api(`${base()}&name=${encodeURIComponent('50%_')}`)).expect(200)).body;
    expect(pct.items.map((w: { name: string }) => w.name)).toEqual(['Mahesh 50%_Off']);
    const any = (await ctx.http().get(api(`${base()}&name=${encodeURIComponent('%%')}`)).expect(200)).body;
    expect(any.total).toBe(0); // not "match everything"
  });

  it('needs at least 2 letters', async () => {
    await ctx.http().get(api(`${base()}&name=s`)).expect(400);
  });

  it('only the first page of a real search is counted as a search', async () => {
    const count = async () => (await ctx.db.query(`SELECT count(*)::int AS n FROM events WHERE event_name = 'search_performed'`))[0].n as number;
    const before = await count();
    await ctx.http().get(api(`${base()}&limit=10`)).expect(200);
    await ctx.http().get(api(`${base()}&limit=10&offset=10`)).expect(200);
    await ctx.http().get(api(`${base()}&name=su`)).expect(200);
    await ctx.http().get(api(`${base()}&name=sur`)).expect(200);
    expect(await count()).toBe(before + 1);
  });
});
