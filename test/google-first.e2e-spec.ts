import { api, clearOtpCooldown, createTestApp, ids, loginWithPhone, nextPhone, onboardWorker, TestContext } from './helpers';

/**
 * Google-first sign-in: phone OTP is not a login method (unless the dev switch is on);
 * people verify their phone by WhatsApp OTP once, when they first need it.
 */
describe('Google-first auth with one-time phone verification (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;
  let sub = 1000;

  const google = async (email: string, name = 'Test User') =>
    (await ctx.http().post(api('/auth/google')).send({ idToken: `google:sub-${sub++}:${email}:${name}` }).expect(200)).body;
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const linkPhone = async (token: string, phone: string) => {
    const sent = await ctx.http().post(api('/auth/link/phone/send')).set(bearer(token)).send({ phone }).expect(200);
    return ctx.http().post(api('/auth/link/phone/verify')).set(bearer(token)).send({ phone, code: sent.body.devCode });
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('super admin comes from the email allowlist on Google sign-in, with no phone needed', async () => {
    const boss = await google('Boss@Example.com', 'Boss');
    expect(boss.user.roles).toContain('super_admin');
    expect(boss.user.phone).toBeNull();
    await ctx.http().get(api('/admin/analytics/summary')).set(bearer(boss.tokens.accessToken)).expect(200);

    const other = await google('someone@example.com');
    expect(other.user.roles).not.toContain('super_admin');
  });

  it('customer: browsing works without a phone; the first "show number" asks for one-time verification', async () => {
    const worker = await onboardWorker(ctx, { name: 'Verified Worker', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    const g = await google('customer1@example.com', 'Customer One');
    let token = g.tokens.accessToken;
    await ctx.http().post(api('/me/roles')).set(bearer(token)).send({ role: 'customer' }).expect(201);
    token = (await ctx.http().post(api('/auth/refresh')).send({ refreshToken: g.tokens.refreshToken }).expect(200)).body.tokens.accessToken;

    await ctx.http().get(api(`/search/workers?skillId=${ref.plumberId}&areaId=${ref.vaishaliId}`)).set(bearer(token)).expect(200);
    const blocked = await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(bearer(token)).send({ skillId: ref.plumberId }).expect(403);
    expect(blocked.body.code).toBe('PHONE_NOT_VERIFIED');

    const linked = await linkPhone(token, nextPhone());
    expect(linked.status).toBe(200);
    expect(linked.body).toMatchObject({ merged: false, user: { phoneVerified: true } });
    await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(bearer(token)).send({ skillId: ref.plumberId }).expect(200);

    // verified once: asking again for the same number is refused (no OTP sent, no cost)
    const again = await ctx.http().post(api('/auth/link/phone/send')).set(bearer(token)).send({ phone: linked.body.user.phone }).expect(409);
    expect(again.body.code).toBe('PHONE_ALREADY_VERIFIED');
  });

  it('a number that belongs to an older phone-only account: the new Google account is merged into it', async () => {
    const old = await loginWithPhone(ctx); // e.g. created before Google sign-in existed
    await ctx.http().patch(api('/me')).set(old.auth).send({ name: 'Old Account' }).expect(200);
    await ctx.http().post(api('/me/roles')).set(old.auth).send({ role: 'customer' }).expect(201);

    const g = await google('merge.me@example.com', 'Merge Me');
    await clearOtpCooldown(ctx, old.phone);
    const res = await linkPhone(g.tokens.accessToken, old.phone);
    expect(res.status).toBe(200);
    expect(res.body.merged).toBe(true);
    expect(res.body.user).toMatchObject({ id: old.userId, name: 'Old Account', email: 'merge.me@example.com', phoneVerified: true });
    expect(res.body.tokens.accessToken).toBeTruthy();

    // the new tokens belong to the old account; the empty Google account is gone
    const me = await ctx.http().get(api('/me')).set(bearer(res.body.tokens.accessToken)).expect(200);
    expect(me.body.id).toBe(old.userId);
    const [{ count }] = await ctx.db.query(`SELECT count(*)::int AS count FROM users WHERE id = $1`, [g.user.id]);
    expect(count).toBe(0);

    // next Google sign-in lands straight in the old account
    const again = await ctx.http().post(api('/auth/google')).send({ idToken: `google:sub-${sub - 1}:merge.me@example.com:Merge Me` }).expect(200);
    expect(again.body.user.id).toBe(old.userId);
  });

  it('a code only works for the account that requested it', async () => {
    const a = await google('a.code@example.com');
    const b = await google('b.code@example.com');
    const phone = nextPhone();
    const sent = await ctx.http().post(api('/auth/link/phone/send')).set(bearer(a.tokens.accessToken)).send({ phone }).expect(200);
    const res = await ctx.http().post(api('/auth/link/phone/verify')).set(bearer(b.tokens.accessToken)).send({ phone, code: sent.body.devCode }).expect(401);
    expect(res.body.code).toBe('OTP_INVALID');
  });

  it('caps verification OTPs per account per day (protects the WhatsApp bill)', async () => {
    const g = await google('spammer@example.com');
    for (let i = 0; i < 5; i++) {
      await ctx.http().post(api('/auth/link/phone/send')).set(bearer(g.tokens.accessToken)).send({ phone: nextPhone() }).expect(200);
    }
    const res = await ctx.http().post(api('/auth/link/phone/send')).set(bearer(g.tokens.accessToken)).send({ phone: nextPhone() }).expect(429);
    expect(res.body.code).toBe('PHONE_VERIFY_LIMIT');
  });
  it('a Google account email is fixed: cannot be changed or removed', async () => {
    const g = await google('fixed-email@example.com', 'Fixed Email');
    expect(g.user).toMatchObject({ email: 'fixed-email@example.com', emailVerified: true });
    const change = await ctx.http().patch(api('/me')).set(bearer(g.tokens.accessToken)).send({ email: 'other@example.com' }).expect(403);
    expect(change.body.code).toBe('EMAIL_FROM_GOOGLE');
    await ctx.http().patch(api('/me')).set(bearer(g.tokens.accessToken)).send({ email: '' }).expect(403);
    // saving the same address (e.g. the form re-sent) is fine
    await ctx.http().patch(api('/me')).set(bearer(g.tokens.accessToken)).send({ email: 'fixed-email@example.com', name: 'Renamed' }).expect(200);
  });

  it('verification on: a number cannot just be typed in, and a typed (unverified) number goes to whoever proves it', async () => {
    const a = await google('typed-a@example.com', 'Typed A');
    const refused = await ctx.http().patch(api('/me')).set(bearer(a.tokens.accessToken)).send({ phone: nextPhone() }).expect(403);
    expect(refused.body.code).toBe('PHONE_VERIFICATION_REQUIRED');

    // A number someone typed in while verification was off (never proven)
    const phone = nextPhone();
    await ctx.db.query(`UPDATE users SET phone = $2, phone_verified_at = NULL WHERE id = $1`, [a.user.id, `+91${phone}`]);
    const b = await google('typed-b@example.com', 'Typed B');
    const linked = await linkPhone(b.tokens.accessToken, phone);
    expect(linked.status).toBe(200);
    expect(linked.body).toMatchObject({ merged: false, user: { id: b.user.id, phoneVerified: true } });
    const [row] = await ctx.db.query(`SELECT phone FROM users WHERE id = $1`, [a.user.id]);
    expect(row.phone).toBeNull();
  });
});

describe('Phone login switched off (production default)', () => {
  let ctx: TestContext;
  const original = process.env.PHONE_LOGIN_ENABLED;

  beforeAll(async () => {
    process.env.PHONE_LOGIN_ENABLED = 'false';
    jest.resetModules();
    const helpers = await import('./helpers');
    ctx = await helpers.createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
    process.env.PHONE_LOGIN_ENABLED = original;
  });

  it('phone OTP login is refused; Google sign-in still works', async () => {
    const send = await ctx.http().post(api('/auth/otp/send')).send({ phone: nextPhone() }).expect(403);
    expect(send.body.code).toBe('PHONE_LOGIN_DISABLED');
    await ctx.http().post(api('/auth/otp/verify')).send({ phone: nextPhone(), code: '123456' }).expect(403);
    await ctx.http().post(api('/auth/google')).send({ idToken: 'google:sub-77:off@example.com:Off' }).expect(200);
  });

});
