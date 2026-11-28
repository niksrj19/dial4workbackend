import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { PublicDataService } from '../src/modules/public-data/public-data.service';
import { api, createTestApp, loginAs, staff, superAdmin, Session, TestContext } from './helpers';

/**
 * Admin dashboard in one call (cached), and the cache-invalidation outbox for public lists:
 * this API's cache and the frontend's are cleared on every change, retried until the frontend says OK.
 */
describe('Caching and invalidation (e2e)', () => {
  let ctx: TestContext;
  let admin: Session;
  let frontend: Server;
  /** What the fake frontend received, and what it answers. */
  const calls: { tag: string | null; secret: string | undefined }[] = [];
  let frontendStatus = 200;

  beforeAll(async () => {
    frontend = createServer((req, res) => {
      calls.push({ tag: new URL(req.url ?? '/', 'http://x').searchParams.get('tag'), secret: req.headers['x-revalidate-secret'] as string | undefined });
      res.statusCode = frontendStatus;
      res.end('{}');
    });
    await new Promise<void>((r) => frontend.listen(0, '127.0.0.1', r));
    process.env.FRONTEND_REVALIDATE_URL = `http://127.0.0.1:${(frontend.address() as AddressInfo).port}/api/revalidate`;
    process.env.REVALIDATE_SECRET = 'test-revalidate-secret-123';
    ctx = await createTestApp();
    admin = await superAdmin(ctx);
  });
  afterAll(async () => {
    delete process.env.FRONTEND_REVALIDATE_URL;
    delete process.env.REVALIDATE_SECRET;
    await ctx.app.close();
    await new Promise((r) => frontend.close(r));
  });

  const pending = async (tag: string) =>
    (await ctx.db.query(`SELECT count(*)::int AS n FROM public_data_changes WHERE tag = $1 AND processed_at IS NULL`, [tag]))[0].n as number;

  describe('admin dashboard', () => {
    it('returns every section in one call, cached until "fresh"', async () => {
      const first = (await ctx.http().get(api('/admin/analytics/dashboard')).set(admin.auth).expect(200)).body;
      for (const key of ['summary', 'trend', 'skills', 'categories', 'workers', 'cities', 'areas', 'demand', 'terms', 'hours', 'funnel', 'cachedAt']) {
        expect(first).toHaveProperty(key);
      }
      const again = (await ctx.http().get(api('/admin/analytics/dashboard')).set(admin.auth).expect(200)).body;
      expect(again.cachedAt).toBe(first.cachedAt);

      await new Promise((r) => setTimeout(r, 5));
      const fresh = (await ctx.http().get(api('/admin/analytics/dashboard?fresh=true')).set(admin.auth).expect(200)).body;
      expect(fresh.cachedAt).not.toBe(first.cachedAt);
    });

    it('analysts can read it; customers cannot', async () => {
      const analyst = await staff(ctx, ['analyst']);
      await ctx.http().get(api('/admin/analytics/dashboard')).set(analyst.auth).expect(200);
      const customer = await loginAs(ctx, 'customer');
      await ctx.http().get(api('/admin/analytics/dashboard')).set(customer.auth).expect(403);
    });
  });

  describe('paged admin lists', () => {
    it('reported reviews and users come back as { items, total, limit, offset }', async () => {
      const reports = (await ctx.http().get(api('/admin/reviews/reports?limit=5')).set(admin.auth).expect(200)).body;
      expect(reports).toMatchObject({ total: expect.any(Number), limit: 5, offset: 0 });
      const users = (await ctx.http().get(api('/admin/users?limit=2&offset=0')).set(admin.auth).expect(200)).body;
      expect(users.items.length).toBeLessThanOrEqual(2);
      expect(users.total).toBeGreaterThanOrEqual(users.items.length);
    });
  });

  describe('public lists: API cache + frontend cache', () => {
    it('a new city shows in the picker straight away and the frontend is told', async () => {
      const [rj] = (await ctx.http().get(api('/locations/states')).expect(200)).body.filter((s: { code: string }) => s.code === 'RJ');
      const before = (await ctx.http().get(api(`/locations/states/${rj.id}/cities`)).expect(200)).body; // now cached
      calls.length = 0;

      await ctx.http().post(api('/admin/locations/cities')).set(admin.auth).send({ stateId: rj.id, nameEn: 'Pushkar', nameHi: 'पुष्कर' }).expect(201);
      const after = (await ctx.http().get(api(`/locations/states/${rj.id}/cities`)).expect(200)).body;
      expect(after).toHaveLength(before.length + 1);
      expect(calls).toContainEqual({ tag: 'locations', secret: 'test-revalidate-secret-123' });
      expect(await pending('locations')).toBe(0);
    });

    it('a change made outside the API (script) is picked up from the outbox', async () => {
      const [rj] = (await ctx.http().get(api('/locations/states')).expect(200)).body.filter((s: { code: string }) => s.code === 'RJ');
      const before = (await ctx.http().get(api(`/locations/states/${rj.id}/cities`)).expect(200)).body;

      await ctx.db.query(`INSERT INTO cities (state_id, name_en, name_hi) VALUES ($1, 'Kekri', 'केकड़ी')`, [rj.id]);
      await ctx.db.query(`INSERT INTO public_data_changes (tag) VALUES ('locations')`);
      // still the cached list until the outbox is processed (every minute, or now:)
      expect((await ctx.http().get(api(`/locations/states/${rj.id}/cities`)).expect(200)).body).toHaveLength(before.length);
      await ctx.app.get(PublicDataService).drain();
      expect((await ctx.http().get(api(`/locations/states/${rj.id}/cities`)).expect(200)).body).toHaveLength(before.length + 1);
    });

    it('if the frontend is down the change stays pending and is retried', async () => {
      frontendStatus = 503;
      await ctx.http().post(api('/admin/categories')).set(admin.auth).send({ slug: 'painting-cache', nameEn: 'Painting', nameHi: 'पेंटिंग' }).expect(201);
      expect(await pending('catalog')).toBe(1);
      const [row] = await ctx.db.query(`SELECT attempts, last_error FROM public_data_changes WHERE tag = 'catalog' AND processed_at IS NULL`);
      expect(row).toMatchObject({ attempts: 1, last_error: 'HTTP 503' });
      // the API's own cache was still cleared: the new category is visible
      const cats = (await ctx.http().get(api('/categories')).expect(200)).body;
      expect(cats.map((c: { slug: string }) => c.slug)).toContain('painting-cache');

      frontendStatus = 200;
      await ctx.app.get(PublicDataService).drain();
      expect(await pending('catalog')).toBe(0);
    });

    it('publishing an agreement tells the frontend too', async () => {
      calls.length = 0;
      await ctx.http().post(api('/admin/agreements')).set(admin.auth)
        .send({ type: 'worker_partner', version: '9.0', language: 'en', summary: ['Updated terms'], content: 'Updated worker partner agreement text for the cache test.' })
        .expect(201);
      expect(calls.map((c) => c.tag)).toContain('agreements');
    });
  });
});
