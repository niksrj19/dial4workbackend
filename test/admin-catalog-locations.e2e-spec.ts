import { api, clearOtpCooldown, createTestApp, loginAs, loginWithPhone, staff, superAdmin, Session, TestContext } from './helpers';

/** Admin portal setup of countries → states → cities → areas, and categories → skills. */
describe('Admin: locations and catalog (e2e)', () => {
  let ctx: TestContext;
  let admin: Session;

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = await superAdmin(ctx);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('only ops admin / super admin can use the admin routes', async () => {
    const customer = await loginAs(ctx, 'customer');
    const analyst = await staff(ctx, ['analyst']);
    const ops = await staff(ctx, ['ops_admin']);
    for (const path of ['/admin/locations/countries', '/admin/categories']) {
      await ctx.http().get(api(path)).expect(401);
      await ctx.http().get(api(path)).set(customer.auth).expect(403);
      await ctx.http().get(api(path)).set(analyst.auth).expect(403);
      await ctx.http().get(api(path)).set(ops.auth).expect(200);
    }
    await ctx.http().post(api('/admin/locations/countries')).set(customer.auth).send({ code: 'NP', nameEn: 'Nepal', nameHi: 'नेपाल' }).expect(403);
    await ctx.http().post(api('/admin/categories')).set(analyst.auth).send({ slug: 'x-cat', nameEn: 'X', nameHi: 'X' }).expect(403);
  });

  it('adding and removing admins: only super admin can, and removal works at once on the same login', async () => {
    const ops = await staff(ctx, ['ops_admin']);
    const target = await loginAs(ctx, 'customer');
    // ops admins cannot hand out roles
    await ctx.http().put(api(`/admin/users/${target.userId}/roles`)).set(ops.auth).send({ roles: ['ops_admin'] }).expect(403);
    // a staff filter lists the new admin
    const list = await ctx.http().get(api('/admin/users?role=ops_admin&limit=100')).set(admin.auth).expect(200);
    expect(list.body.items.map((u: { id: string }) => u.id)).toContain(ops.userId);
    // removing the role signs them out everywhere at once: the same token no longer works anywhere
    await ctx.http().get(api('/admin/categories')).set(ops.auth).expect(200);
    const res = await ctx.http().put(api(`/admin/users/${ops.userId}/roles`)).set(admin.auth).send({ roles: [] }).expect(200);
    expect(res.body.roles).not.toContain('ops_admin');
    expect((await ctx.http().get(api('/admin/categories')).set(ops.auth).expect(401)).body.code).toBe('SESSION_ENDED');
    expect((await ctx.http().get(api('/me')).set(ops.auth).expect(401)).body.code).toBe('SESSION_ENDED');
    await ctx.http().post(api('/auth/refresh')).send({ refreshToken: ops.refreshToken }).expect(401);
    // signing in again works, as a normal user
    await clearOtpCooldown(ctx, ops.phone);
    const again = await loginWithPhone(ctx, ops.phone);
    await ctx.http().get(api('/me')).set(again.auth).expect(200);
    await ctx.http().get(api('/admin/categories')).set(again.auth).expect(403);
  });

  it('suspending signs the person out at once; their old login keeps failing after re-activation', async () => {
    const w = await loginAs(ctx, 'customer');
    await ctx.http().get(api('/me')).set(w.auth).expect(200);
    await ctx.http().patch(api(`/admin/users/${w.userId}/status`)).set(admin.auth).send({ status: 'suspended', reason: 'test' }).expect(200);
    expect((await ctx.http().get(api('/me')).set(w.auth).expect(401)).body.code).toBe('SESSION_ENDED');
    await ctx.http().patch(api(`/admin/users/${w.userId}/status`)).set(admin.auth).send({ status: 'active' }).expect(200);
    expect((await ctx.http().get(api('/me')).set(w.auth).expect(401)).body.code).toBe('SESSION_ENDED');
  });

  it('a deleted user is signed out at once', async () => {
    const c = await loginAs(ctx, 'customer');
    await ctx.http().post(api(`/admin/users/${c.userId}/delete`)).set(admin.auth).send({ reason: 'test delete' }).expect(200);
    expect((await ctx.http().get(api('/me')).set(c.auth).expect(401)).body.code).toBe('SESSION_ENDED');
  });

  it('builds a country → state → city → area chain that the public pickers then show', async () => {
    const country = (await ctx.http().post(api('/admin/locations/countries')).set(admin.auth).send({ code: 'np', nameEn: ' Nepal ', nameHi: 'नेपाल' }).expect(201)).body;
    expect(country).toMatchObject({ code: 'NP', nameEn: 'Nepal', isActive: true });

    const dupCountry = await ctx.http().post(api('/admin/locations/countries')).set(admin.auth).send({ code: 'NP', nameEn: 'Nepal 2', nameHi: 'नेपाल' }).expect(409);
    expect(dupCountry.body.code).toBe('ALREADY_EXISTS');

    const state = (await ctx.http().post(api('/admin/locations/states')).set(admin.auth).send({ countryId: country.id, code: 'BA', nameEn: 'Bagmati', nameHi: 'बागमती' }).expect(201)).body;
    // same state code is fine in another country (IN already has states from the seed)
    expect(state.countryId).toBe(country.id);
    await ctx.http().post(api('/admin/locations/states')).set(admin.auth).send({ countryId: country.id, code: 'BA', nameEn: 'Other', nameHi: 'अन्य' }).expect(409);
    await ctx.http().post(api('/admin/locations/states')).set(admin.auth).send({ countryId: 999999, code: 'ZZ', nameEn: 'Nowhere', nameHi: 'कहीं नहीं' }).expect(404);

    const city = (await ctx.http().post(api('/admin/locations/cities')).set(admin.auth).send({ stateId: state.id, nameEn: 'Kathmandu', nameHi: 'काठमांडू' }).expect(201)).body;
    const area = (await ctx.http().post(api('/admin/locations/areas')).set(admin.auth).send({ cityId: city.id, nameEn: 'Thamel', nameHi: 'ठमेल', lat: 27.715, lng: 85.312 }).expect(201)).body;
    expect(area.location).toMatchObject({ type: 'Point', coordinates: [85.312, 27.715] });

    const countries = (await ctx.http().get(api('/locations/countries')).expect(200)).body;
    expect(countries.map((c: { code: string }) => c.code)).toEqual(expect.arrayContaining(['IN', 'NP']));
    const states = (await ctx.http().get(api(`/locations/states?countryId=${country.id}`)).expect(200)).body;
    expect(states.map((s: { nameEn: string }) => s.nameEn)).toEqual(['Bagmati']);
    expect((await ctx.http().get(api(`/locations/states/${state.id}/cities`)).expect(200)).body).toHaveLength(1);
    expect((await ctx.http().get(api(`/locations/cities/${city.id}/areas`)).expect(200)).body).toHaveLength(1);
  });

  it('switching a row off hides it from the pickers but keeps it in the admin list', async () => {
    const [india] = (await ctx.http().get(api('/admin/locations/countries')).set(admin.auth).expect(200)).body.filter((c: { code: string }) => c.code === 'IN');
    const allIndian = (await ctx.http().get(api(`/admin/locations/states?countryId=${india.id}`)).set(admin.auth).expect(200)).body;
    const haryana = allIndian.find((s: { code: string }) => s.code === 'HR');

    await ctx.http().patch(api(`/admin/locations/states/${haryana.id}`)).set(admin.auth).send({ isActive: false, nameHi: 'हरियाणा राज्य' }).expect(200);
    let pub = (await ctx.http().get(api(`/locations/states?countryId=${india.id}`)).expect(200)).body;
    expect(pub.find((s: { id: number }) => s.id === haryana.id)).toBeUndefined();
    const adminList = (await ctx.http().get(api(`/admin/locations/states?countryId=${india.id}`)).set(admin.auth).expect(200)).body;
    expect(adminList.find((s: { id: number }) => s.id === haryana.id)).toMatchObject({ isActive: false, nameHi: 'हरियाणा राज्य' });

    // a switched-off country hides all its states
    await ctx.http().patch(api(`/admin/locations/countries/${india.id}`)).set(admin.auth).send({ isActive: false }).expect(200);
    pub = (await ctx.http().get(api(`/locations/states?countryId=${india.id}`)).expect(200)).body;
    expect(pub).toHaveLength(0);
    await ctx.http().patch(api(`/admin/locations/countries/${india.id}`)).set(admin.auth).send({ isActive: true }).expect(200);
    await ctx.http().patch(api(`/admin/locations/states/${haryana.id}`)).set(admin.auth).send({ isActive: true }).expect(200);

    // admin changes are audit-logged
    const [{ count }] = await ctx.db.query(`SELECT count(*)::int AS count FROM admin_audit_log WHERE action LIKE 'state.%' OR action LIKE 'country.%'`);
    expect(count).toBeGreaterThanOrEqual(4);
  });

  it('categories and skills: create, rename, move, switch off — search follows straight away', async () => {
    const cat = (await ctx.http().post(api('/admin/categories')).set(admin.auth).send({ slug: 'gardening', nameEn: 'Gardening', nameHi: 'बागवानी', icon: 'leaf', sortOrder: 50 }).expect(201)).body;
    const dup = await ctx.http().post(api('/admin/categories')).set(admin.auth).send({ slug: 'gardening', nameEn: 'Garden', nameHi: 'बाग' }).expect(409);
    expect(dup.body.code).toBe('ALREADY_EXISTS');

    const skill = (await ctx.http().post(api('/admin/skills')).set(admin.auth).send({ categoryId: cat.id, slug: 'gardener', nameEn: 'Gardener', nameHi: 'माली' }).expect(201)).body;
    await ctx.http().post(api(`/admin/skills/${skill.id}/synonyms`)).set(admin.auth).send({ term: 'mali' }).expect(201);

    let suggest = (await ctx.http().get(api('/skills/suggest?q=mali')).expect(200)).body;
    expect(suggest.map((s: { skillId: number }) => s.skillId)).toContain(skill.id);

    const all = (await ctx.http().get(api('/admin/categories')).set(admin.auth).expect(200)).body;
    expect(all.find((c: { id: number }) => c.id === cat.id).skills[0]).toMatchObject({ slug: 'gardener', synonyms: ['mali'] });

    await ctx.http().patch(api(`/admin/skills/${skill.id}`)).set(admin.auth).send({ nameEn: 'Garden Worker' }).expect(200);
    await ctx.http().patch(api(`/admin/skills/${skill.id}`)).set(admin.auth).send({ categoryId: 999999 }).expect(404);
    await ctx.http().patch(api(`/admin/skills/${skill.id}`)).set(admin.auth).send({ isActive: false }).expect(200);
    suggest = (await ctx.http().get(api('/skills/suggest?q=mali')).expect(200)).body;
    expect(suggest.map((s: { skillId: number }) => s.skillId)).not.toContain(skill.id);

    await ctx.http().patch(api(`/admin/categories/${cat.id}`)).set(admin.auth).send({ isActive: false }).expect(200);
    const publicCats = (await ctx.http().get(api('/categories')).expect(200)).body;
    expect(publicCats.find((c: { id: number }) => c.id === cat.id)).toBeUndefined();
    const adminCats = (await ctx.http().get(api('/admin/categories')).set(admin.auth).expect(200)).body;
    expect(adminCats.find((c: { id: number }) => c.id === cat.id)).toMatchObject({ isActive: false });
  });
});
