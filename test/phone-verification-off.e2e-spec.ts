import { api, createTestApp, ids, nextPhone, onboardWorker, TestContext } from './helpers';

/**
 * PHONE_VERIFICATION_ENABLED=false (the launch setting): nobody is asked for a WhatsApp code.
 * Workers type their number in; customers reveal numbers straight away.
 */
describe('Phone verification switched off (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;
  let sub = 5000;

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  /** Google sign-in + role + refreshed token. */
  const googleAs = async (role: 'customer' | 'worker', name: string) => {
    const g = (await ctx.http().post(api('/auth/google')).send({ idToken: `google:off-${sub++}:off${sub}@example.com:${name}` }).expect(200)).body;
    await ctx.http().post(api('/me/roles')).set(bearer(g.tokens.accessToken)).send({ role }).expect(201);
    const r = (await ctx.http().post(api('/auth/refresh')).send({ refreshToken: g.tokens.refreshToken }).expect(200)).body;
    return { token: r.tokens.accessToken as string, userId: g.user.id as string, me: g.user };
  };

  beforeAll(async () => {
    process.env.PHONE_VERIFICATION_ENABLED = 'false';
    ctx = await createTestApp();
    ref = await ids(ctx);
  });
  afterAll(async () => {
    process.env.PHONE_VERIFICATION_ENABLED = 'true';
    await ctx.app.close();
  });

  it('tells the app that no verification is needed, and the OTP endpoints are off', async () => {
    const c = await googleAs('customer', 'Off Customer');
    expect(c.me.phoneVerificationRequired).toBe(false);
    const res = await ctx.http().post(api('/auth/link/phone/send')).set(bearer(c.token)).send({ phone: nextPhone() }).expect(404);
    expect(res.body.code).toBe('PHONE_VERIFICATION_OFF');
    await ctx.http().post(api('/auth/link/phone/verify')).set(bearer(c.token)).send({ phone: nextPhone(), code: '123456' }).expect(404);
  });

  it('a Google worker becomes listed once they type their number — no OTP', async () => {
    const w = await googleAs('worker', 'Typed Number Worker');
    await ctx.http().patch(api('/me')).set(bearer(w.token)).send({ name: 'Typed Number Worker' }).expect(200);
    await ctx.http().put(api('/workers/me/skills')).set(bearer(w.token)).send({ skillIds: [ref.plumberId] }).expect(200);
    await ctx.http().put(api('/workers/me/profile')).set(bearer(w.token)).send({ experienceBand: '1-3', areaId: ref.vaishaliId, travelRadiusKm: 10 }).expect(200);
    await ctx.http().post(api(`/agreements/${ref.agreementId}/accept`)).set(bearer(w.token)).expect(201);
    await ctx.http().put(api('/me/consents')).set(bearer(w.token)).send({ consents: [{ purpose: 'show_phone', granted: true }] }).expect(200);

    let profile = (await ctx.http().get(api('/workers/me/profile')).set(bearer(w.token)).expect(200)).body;
    expect(profile.checklist.phoneVerified).toBe(false); // no number yet
    expect(profile.readyToList).toBe(false);

    const phone = nextPhone();
    const me = (await ctx.http().patch(api('/me')).set(bearer(w.token)).send({ phone }).expect(200)).body;
    expect(me).toMatchObject({ phone: `+91${phone}`, phoneVerified: false });
    profile = (await ctx.http().get(api('/workers/me/profile')).set(bearer(w.token)).expect(200)).body;
    expect(profile.checklist.phoneVerified).toBe(true);
    expect(profile.readyToList).toBe(true);

    // listed → a Google customer with no phone at all can reveal the number straight away
    const c = await googleAs('customer', 'No Phone Customer');
    const shown = await ctx.http().post(api(`/workers/${w.userId}/reveal`)).set(bearer(c.token)).send({ skillId: ref.plumberId }).expect(200);
    expect(shown.body.phone).toBe(`+91${phone}`);
  });

  it('a typed number is still checked: format and one account per number', async () => {
    const taken = await onboardWorker(ctx, { name: 'Phone Owner', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    const w = await googleAs('worker', 'Second Worker');
    const bad = await ctx.http().patch(api('/me')).set(bearer(w.token)).send({ phone: '12345' }).expect(400);
    expect(bad.body.code).toBe('INVALID_PHONE');
    const dup = await ctx.http().patch(api('/me')).set(bearer(w.token)).send({ phone: taken.phone }).expect(409);
    expect(dup.body.code).toBe('PHONE_TAKEN');
  });
});
