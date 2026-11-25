import { api, createTestApp, nextPhone, TestContext } from './helpers';

/** The web app (Vercel) passes the visitor IP with a shared secret; nobody else can. */
describe('Visitor IP from the web app (e2e)', () => {
  let ctx: TestContext;
  const SECRET = 'test-internal-secret-shared-with-the-web-app-1234';
  const send = (headers: Record<string, string>) => ctx.http().post(api('/auth/otp/send')).set(headers).send({ phone: nextPhone() });

  beforeAll(async () => {
    process.env.THROTTLE_IN_TESTS = 'true'; // rate limits are normally off in tests
    ctx = await createTestApp();
  });
  afterAll(async () => {
    delete process.env.THROTTLE_IN_TESTS;
    await ctx.app.close();
  });

  it('with the secret, each visitor gets their own rate limit (5 OTP sends / minute)', async () => {
    for (let i = 0; i < 5; i++) await send({ 'X-Internal-Secret': SECRET, 'X-Client-IP': '49.36.1.1' }).expect(200);
    await send({ 'X-Internal-Secret': SECRET, 'X-Client-IP': '49.36.1.1' }).expect(429);
    await send({ 'X-Internal-Secret': SECRET, 'X-Client-IP': '103.2.2.2' }).expect(200); // a different visitor is not blocked
  });

  it('without the right secret the header is ignored — rotating fake IPs does not escape the limit', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await send({ 'X-Internal-Secret': 'wrong-secret', 'X-Client-IP': `10.0.0.${i + 1}` })).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses[5]).toBe(429);
  });

  it('a value that is not an IP address is ignored even with the secret', async () => {
    // same connection IP as the previous test, which is already rate-limited
    await send({ 'X-Internal-Secret': SECRET, 'X-Client-IP': 'not-an-ip' }).expect(429);
  });
});
