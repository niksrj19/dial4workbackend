import { api, createTestApp, ids, loginAs, loginWithPhone, onboardWorker, TestContext } from './helpers';

describe('Profile photos on Cloudflare R2 (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('issues a signed upload URL inside the user\'s own folder', async () => {
    const u = await loginWithPhone(ctx);
    const res = await ctx.http().post(api('/me/photo/upload-url')).set(u.auth).send({ contentType: 'image/jpeg', sizeBytes: 250_000 }).expect(201);
    expect(res.body).toMatchObject({ method: 'PUT', expiresInSec: 300, headers: { 'Content-Type': 'image/jpeg', 'Content-Length': '250000' } });
    expect(res.body.key).toMatch(new RegExp(`^profile-photos/${u.userId}/[0-9a-f-]{36}\\.jpg$`));
    expect(res.body.uploadUrl).toContain(res.body.key);
  });

  it('rejects non-image types and files over the size limit', async () => {
    const u = await loginWithPhone(ctx);
    await ctx.http().post(api('/me/photo/upload-url')).set(u.auth).send({ contentType: 'application/pdf', sizeBytes: 1000 }).expect(400);
    const big = await ctx.http().post(api('/me/photo/upload-url')).set(u.auth).send({ contentType: 'image/png', sizeBytes: 6 * 1024 * 1024 }).expect(400);
    expect(big.body.code).toBe('UPLOAD_TOO_LARGE');
  });

  it('confirming before the file is uploaded fails', async () => {
    const u = await loginWithPhone(ctx);
    const { body } = await ctx.http().post(api('/me/photo/upload-url')).set(u.auth).send({ contentType: 'image/jpeg', sizeBytes: 1000 }).expect(201);
    const res = await ctx.http().put(api('/me/photo')).set(u.auth).send({ key: body.key }).expect(400);
    expect(res.body.code).toBe('UPLOAD_NOT_FOUND');
  });

  it("nobody can attach another user's upload", async () => {
    const a = await loginWithPhone(ctx);
    const b = await loginWithPhone(ctx);
    const { body } = await ctx.http().post(api('/me/photo/upload-url')).set(a.auth).send({ contentType: 'image/jpeg', sizeBytes: 1000 }).expect(201);
    ctx.storage.put(body.key, 1000, 'image/jpeg');
    await ctx.http().put(api('/me/photo')).set(b.auth).send({ key: body.key }).expect(403);
  });

  it('a file uploaded with the wrong type is deleted and refused', async () => {
    const u = await loginWithPhone(ctx);
    const { body } = await ctx.http().post(api('/me/photo/upload-url')).set(u.auth).send({ contentType: 'image/jpeg', sizeBytes: 1000 }).expect(201);
    ctx.storage.put(body.key, 1000, 'text/html');
    const res = await ctx.http().put(api('/me/photo')).set(u.auth).send({ key: body.key }).expect(400);
    expect(res.body.code).toBe('UPLOAD_TYPE_NOT_ALLOWED');
    expect(ctx.storage.deleted).toContain(body.key);
  });

  it('saves the public URL, replaces the old photo, and removal deletes it', async () => {
    const u = await loginWithPhone(ctx);
    const upload = async () => {
      const { body } = await ctx.http().post(api('/me/photo/upload-url')).set(u.auth).send({ contentType: 'image/webp', sizeBytes: 5000 }).expect(201);
      ctx.storage.put(body.key, 5000, 'image/webp');
      const me = await ctx.http().put(api('/me/photo')).set(u.auth).send({ key: body.key }).expect(200);
      return { key: body.key as string, me: me.body };
    };
    const first = await upload();
    expect(first.me.photoUrl).toBe(`https://media.example.test/${first.key}`);
    const second = await upload();
    expect(ctx.storage.deleted).toContain(first.key);
    await ctx.http().delete(api('/me/photo')).set(u.auth).expect(200);
    expect(ctx.storage.deleted).toContain(second.key);
    const me = await ctx.http().get(api('/me')).set(u.auth).expect(200);
    expect(me.body.photoUrl).toBeNull();
  });

  it("a worker's photo shows in search only when they consented to show it", async () => {
    const w = await onboardWorker(ctx, { name: 'Photo Worker', skillIds: [ref.plumberId], areaId: ref.panchsheelId, agreementId: ref.agreementId });
    const { body } = await ctx.http().post(api('/me/photo/upload-url')).set(w.auth).send({ contentType: 'image/jpeg', sizeBytes: 2000 }).expect(201);
    ctx.storage.put(body.key, 2000, 'image/jpeg');
    await ctx.http().put(api('/me/photo')).set(w.auth).send({ key: body.key }).expect(200);

    const find = async () =>
      (await ctx.http().get(api('/search/workers')).query({ skillId: ref.plumberId, areaId: ref.panchsheelId }).expect(200)).body.items.find(
        (i: { id: string }) => i.id === w.userId,
      );
    expect((await find()).photoUrl).toBeNull();

    await ctx.http().put(api('/me/consents')).set(w.auth).send({ consents: [{ purpose: 'show_photo', granted: true }] }).expect(200);
    expect((await find()).photoUrl).toBe(`https://media.example.test/${body.key}`);
    const profile = await ctx.http().get(api(`/workers/${w.userId}`)).expect(200);
    expect(profile.body.photoUrl).toBe(`https://media.example.test/${body.key}`);
  });

  it('requires login', async () => {
    await ctx.http().post(api('/me/photo/upload-url')).send({ contentType: 'image/jpeg', sizeBytes: 1000 }).expect(401);
    const c = await loginAs(ctx, 'customer', 'Photo Customer');
    expect(c.userId).toBeTruthy();
  });
});
