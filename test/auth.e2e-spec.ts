import { api, clearOtpCooldown, createTestApp, loginWithPhone, nextPhone, refresh, TestContext } from './helpers';

describe('Auth (e2e)', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('WhatsApp OTP login', () => {
    it('sends an OTP (console channel returns devCode) and logs a new user in', async () => {
      const phone = nextPhone();
      const sent = await ctx.http().post(api('/auth/otp/send')).send({ phone }).expect(200);
      expect(sent.body).toMatchObject({ expiresInSec: 300, resendInSec: 30, channel: 'console' });
      expect(sent.body.devCode).toMatch(/^\d{6}$/);

      const res = await ctx.http().post(api('/auth/otp/verify')).send({ phone, code: sent.body.devCode }).expect(200);
      expect(res.body.isNewUser).toBe(true);
      expect(res.body.user).toMatchObject({ phone: `+91${phone}`, phoneVerified: true, roles: [] });
      expect(res.body.tokens.accessToken).toBeTruthy();
      expect(res.body.tokens.refreshToken).toBeTruthy();
    });

    it('never stores the OTP itself', async () => {
      const phone = nextPhone();
      const sent = await ctx.http().post(api('/auth/otp/send')).send({ phone }).expect(200);
      const rows = await ctx.db.query(`SELECT code_hash FROM otp_requests WHERE phone = $1`, [`+91${phone}`]);
      expect(rows[0].code_hash).not.toContain(sent.body.devCode);
      expect(rows[0].code_hash).toHaveLength(64);
    });

    it('returns the same account on the next login', async () => {
      const phone = nextPhone();
      const first = await loginWithPhone(ctx, phone);
      await clearOtpCooldown(ctx, phone);
      const second = await loginWithPhone(ctx, phone);
      expect(second.userId).toBe(first.userId);
    });

    it('rejects invalid numbers with a bilingual message', async () => {
      const en = await ctx.http().post(api('/auth/otp/send')).send({ phone: '12345' }).expect(400);
      expect(en.body).toMatchObject({ code: 'INVALID_PHONE', message: 'Enter a valid 10-digit Indian mobile number' });
      const hi = await ctx.http().post(api('/auth/otp/send')).set('x-lang', 'hi').send({ phone: '12345' }).expect(400);
      expect(hi.body.message).toBe('10 अंकों का सही मोबाइल नंबर डालें');
    });

    it('enforces the 30 second resend cooldown', async () => {
      const phone = nextPhone();
      await ctx.http().post(api('/auth/otp/send')).send({ phone }).expect(200);
      const res = await ctx.http().post(api('/auth/otp/send')).send({ phone }).expect(429);
      expect(res.body.code).toBe('OTP_COOLDOWN');
    });

    it('locks the code after 5 wrong attempts', async () => {
      const phone = nextPhone();
      const sent = await ctx.http().post(api('/auth/otp/send')).send({ phone }).expect(200);
      const wrong = sent.body.devCode === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) {
        await ctx.http().post(api('/auth/otp/verify')).send({ phone, code: wrong }).expect(401);
      }
      const res = await ctx.http().post(api('/auth/otp/verify')).send({ phone, code: sent.body.devCode }).expect(401);
      expect(res.body.code).toBe('OTP_INVALID');
    });

    it('a code works only once', async () => {
      const phone = nextPhone();
      const sent = await ctx.http().post(api('/auth/otp/send')).send({ phone }).expect(200);
      await ctx.http().post(api('/auth/otp/verify')).send({ phone, code: sent.body.devCode }).expect(200);
      await ctx.http().post(api('/auth/otp/verify')).send({ phone, code: sent.body.devCode }).expect(401);
    });

    it('rejects unknown body fields', async () => {
      const res = await ctx.http().post(api('/auth/otp/send')).send({ phone: nextPhone(), isAdmin: true }).expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('tokens', () => {
    it('protects private routes', async () => {
      const res = await ctx.http().get(api('/me')).expect(401);
      expect(res.body.code).toBe('UNAUTHENTICATED');
      await ctx.http().get(api('/me')).set('Authorization', 'Bearer not-a-jwt').expect(401);
    });

    it('rotates refresh tokens and kills the whole session family when an old one is reused', async () => {
      const s1 = await loginWithPhone(ctx);
      const s2 = await refresh(ctx, s1);
      expect(s2.refreshToken).not.toBe(s1.refreshToken);

      // Re-using the rotated-out token LATER (outside the 30s parallel-request grace) = theft signal
      await ctx.db.query(`UPDATE refresh_tokens SET revoked_at = now() - interval '1 minute' WHERE revoked_at IS NOT NULL`);
      const reuse = await ctx.http().post(api('/auth/refresh')).send({ refreshToken: s1.refreshToken }).expect(401);
      expect(reuse.body.code).toBe('REFRESH_INVALID');
      // ...which also revokes the newer token from the same login
      await ctx.http().post(api('/auth/refresh')).send({ refreshToken: s2.refreshToken }).expect(401);
    });

    it('parallel refreshes with the same token (page prefetching) all succeed within the grace window', async () => {
      const s = await loginWithPhone(ctx);
      const results = await Promise.all(
        [1, 2, 3].map(() => ctx.http().post(api('/auth/refresh')).send({ refreshToken: s.refreshToken })),
      );
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      // every returned token keeps working
      for (const r of results) {
        await ctx.http().post(api('/auth/refresh')).send({ refreshToken: r.body.tokens.refreshToken }).expect(200);
      }
    });

    it('refresh tokens are signed with their own secret and are not interchangeable with access tokens', async () => {
      const s = await loginWithPhone(ctx);
      const decode = (t: string) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
      expect(decode(s.accessToken).typ).toBe('access');
      expect(decode(s.refreshToken)).toMatchObject({ typ: 'refresh', sub: s.userId });
      expect(decode(s.refreshToken)).not.toHaveProperty('roles');

      // a refresh token cannot call the API...
      await ctx.http().get(api('/me')).set('Authorization', `Bearer ${s.refreshToken}`).expect(401);
      // ...and an access token cannot be used to refresh
      await ctx.http().post(api('/auth/refresh')).send({ refreshToken: s.accessToken }).expect(401);
    });

    it('rejects a refresh token forged with the access secret', async () => {
      const s = await loginWithPhone(ctx);
      const { JwtService } = await import('@nestjs/jwt');
      const forged = new JwtService().sign(
        { sub: s.userId, fam: 'x', jti: 'y', typ: 'refresh' },
        { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '1d' },
      );
      const res = await ctx.http().post(api('/auth/refresh')).send({ refreshToken: forged }).expect(401);
      expect(res.body.code).toBe('REFRESH_INVALID');
    });

    it('logout revokes the refresh token', async () => {
      const s = await loginWithPhone(ctx);
      await ctx.http().post(api('/auth/logout')).send({ refreshToken: s.refreshToken }).expect(204);
      await ctx.http().post(api('/auth/refresh')).send({ refreshToken: s.refreshToken }).expect(401);
    });
  });

  describe('roles', () => {
    it('lets a user pick customer, and the refreshed token carries it', async () => {
      const s = await loginWithPhone(ctx);
      const me = await ctx.http().post(api('/me/roles')).set(s.auth).send({ role: 'customer' }).expect(201);
      expect(me.body.roles).toEqual(['customer']);
      const fresh = await refresh(ctx, s);
      const payload = JSON.parse(Buffer.from(fresh.accessToken.split('.')[1], 'base64url').toString());
      expect(payload.roles).toEqual(['customer']);
    });

    it('never allows self-assigning a staff role', async () => {
      const s = await loginWithPhone(ctx);
      await ctx.http().post(api('/me/roles')).set(s.auth).send({ role: 'super_admin' }).expect(400);
    });

    it('gives super_admin to phones listed in SUPER_ADMIN_PHONES', async () => {
      await clearOtpCooldown(ctx, '9000000001');
      const s = await loginWithPhone(ctx, '9000000001');
      const me = await ctx.http().get(api('/me')).set(s.auth).expect(200);
      expect(me.body.roles).toContain('super_admin');
    });
  });

  describe('Google sign-in + linking a phone', () => {
    it('creates an account from Google, then requires a verified phone to become a worker', async () => {
      const res = await ctx.http().post(api('/auth/google')).send({ idToken: 'google:sub-123:asha@example.com:Asha Sharma' }).expect(200);
      expect(res.body.user).toMatchObject({ email: 'asha@example.com', name: 'Asha Sharma', phone: null });
      const auth = { Authorization: `Bearer ${res.body.tokens.accessToken}` };

      const blocked = await ctx.http().post(api('/me/roles')).set(auth).send({ role: 'worker' }).expect(403);
      expect(blocked.body.code).toBe('PHONE_NOT_VERIFIED');

      const phone = nextPhone();
      const sent = await ctx.http().post(api('/auth/link/phone/send')).set(auth).send({ phone }).expect(200);
      const linked = await ctx.http().post(api('/auth/link/phone/verify')).set(auth).send({ phone, code: sent.body.devCode }).expect(200);
      expect(linked.body).toMatchObject({ merged: false, user: { phone: `+91${phone}`, phoneVerified: true } });
      expect(linked.body.tokens).toBeUndefined();

      await ctx.http().post(api('/me/roles')).set(auth).send({ role: 'worker' }).expect(201);

      // The same person can now also log in with that phone
      await clearOtpCooldown(ctx, phone);
      const viaPhone = await loginWithPhone(ctx, phone);
      expect(viaPhone.userId).toBe(res.body.user.id);
    });

    it('second Google login returns the same account', async () => {
      const a = await ctx.http().post(api('/auth/google')).send({ idToken: 'google:sub-999:ravi@example.com:Ravi' }).expect(200);
      const b = await ctx.http().post(api('/auth/google')).send({ idToken: 'google:sub-999:ravi@example.com:Ravi' }).expect(200);
      expect(b.body.user.id).toBe(a.body.user.id);
      expect(b.body.isNewUser).toBe(false);
    });

    it('refuses to link a phone that already belongs to another Google account', async () => {
      const first = await ctx.http().post(api('/auth/google')).send({ idToken: 'google:sub-554:first@example.com:First' }).expect(200);
      const owner = { phone: nextPhone() };
      const a = { Authorization: `Bearer ${first.body.tokens.accessToken}` };
      const code = (await ctx.http().post(api('/auth/link/phone/send')).set(a).send({ phone: owner.phone }).expect(200)).body.devCode;
      await ctx.http().post(api('/auth/link/phone/verify')).set(a).send({ phone: owner.phone, code }).expect(200);
      const g = await ctx.http().post(api('/auth/google')).send({ idToken: 'google:sub-555:x@example.com:X' }).expect(200);
      const res = await ctx.http()
        .post(api('/auth/link/phone/send'))
        .set({ Authorization: `Bearer ${g.body.tokens.accessToken}` })
        .send({ phone: owner.phone })
        .expect(409);
      expect(res.body.code).toBe('PHONE_TAKEN');
    });
  });
});
