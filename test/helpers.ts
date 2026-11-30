import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ExampleRecorder } from './example-recorder';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { seed } from '../src/database/seeds/run-seed';
import { buildTypeOrmOptions } from '../src/database/typeorm.options';
import { GoogleVerifier } from '../src/modules/auth/services/google-verifier.service';
import { ConfigService } from '@nestjs/config';
import { AppError } from '../src/common/errors/app-error';
import { GatewayUnavailable, RazorpayGateway, RazorpayOrder, RazorpayPayment, RazorpayRefund } from '../src/modules/payments/razorpay.gateway';
import { SettingsService } from '../src/modules/settings/settings.service';
import { ObjectStorage } from '../src/modules/storage/object-storage';

/** In-memory R2: tests "upload" by calling fakeStorage.put(key, size, type). */
export class FakeStorage extends ObjectStorage {
  objects = new Map<string, { size: number; contentType: string }>();
  deleted: string[] = [];
  get configured() {
    return true;
  }
  async presignPut(key: string, contentType: string, contentLength: number) {
    return `https://fake-r2.test/${key}?type=${encodeURIComponent(contentType)}&len=${contentLength}&sig=abc`;
  }
  put(key: string, size: number, contentType: string) {
    this.objects.set(key, { size, contentType });
  }
  async head(key: string) {
    return this.objects.get(key) ?? null;
  }
  async delete(key: string) {
    this.objects.delete(key);
    this.deleted.push(key);
  }
  publicUrl(key: string) {
    return `https://media.example.test/${key}`;
  }
  keyFromPublicUrl(url: string) {
    return url.startsWith('https://media.example.test/') ? url.slice('https://media.example.test/'.length) : null;
  }
}

/** Fake Google: the "idToken" is "google:<sub>:<email>:<name>". */
export const fakeGoogle = {
  verify: async (idToken: string) => {
    const [prefix, sub, email, name] = idToken.split(':');
    if (prefix !== 'google') throw Object.assign(new Error('bad'), {});
    return { sub, email, name: name ?? null, picture: null };
  },
};

export const TEST_KEY_SECRET = 'test-key-secret-123';
export const TEST_WEBHOOK_SECRET = 'test-webhook-secret-123';

/**
 * Fake Razorpay: no network. Orders are made locally; tests script what Razorpay "reports" for an
 * order (`attempts`) and can make it unreachable (`down`). Signature checks are the real code.
 */
export class FakeRazorpay extends RazorpayGateway {
  orders: RazorpayOrder[] = [];
  attempts = new Map<string, RazorpayPayment[]>();
  refunds = new Map<string, RazorpayRefund[]>();
  refundCalls = 0;
  down = false;
  refuseRefund = false;

  constructor() {
    super(new ConfigService({ razorpay: { keyId: 'rzp_test_FAKEKEY123', keySecret: TEST_KEY_SECRET, webhookSecret: TEST_WEBHOOK_SECRET, apiBase: 'https://razorpay.invalid' } }) as never);
  }
  private maybeDown() {
    if (this.down) throw new GatewayUnavailable('fake razorpay is down');
  }
  async createOrder(amountPaise: number, receipt: string) {
    this.maybeDown();
    const order = { id: `order_T${this.orders.length + 1}x${Date.now().toString(36)}`, amount: amountPaise, currency: 'INR', receipt };
    this.orders.push(order);
    return order;
  }
  async orderPayments(orderId: string) {
    this.maybeDown();
    return this.attempts.get(orderId) ?? [];
  }
  async refund(paymentId: string, amountPaise: number) {
    this.refundCalls += 1;
    this.maybeDown();
    if (this.refuseRefund) throw new AppError('PAYMENT_GATEWAY_ERROR', 400);
    const r: RazorpayRefund = { id: `rfnd_T${this.refundCalls}`, payment_id: paymentId, amount: amountPaise, status: 'processed' };
    this.refunds.set(paymentId, [...(this.refunds.get(paymentId) ?? []), r]);
    return r;
  }
  async refundsOf(paymentId: string) {
    this.maybeDown();
    return this.refunds.get(paymentId) ?? [];
  }
  /** Razorpay says money was taken for this order. */
  capture(orderId: string, amount?: number, id = `pay_T${Math.random().toString(36).slice(2, 12)}`) {
    const order = this.orders.find((o) => o.id === orderId);
    const p: RazorpayPayment = { id, order_id: orderId, amount: amount ?? order?.amount ?? 0, currency: 'INR', status: 'captured' };
    this.attempts.set(orderId, [...(this.attempts.get(orderId) ?? []), p]);
    return p;
  }
}

/** What Checkout hands the browser after a successful payment. */
export function checkoutSuccess(orderId: string, paymentId = `pay_C${Math.random().toString(36).slice(2, 12)}`, secret = TEST_KEY_SECRET) {
  return {
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex'),
  };
}

/** A signed webhook body, as Razorpay would send it. */
export function signedWebhook(body: unknown, secret = TEST_WEBHOOK_SECRET) {
  const raw = JSON.stringify(body);
  return { raw, signature: createHmac('sha256', secret).update(raw).digest('hex') };
}

/** Fresh schema for every test file: drop everything, run migrations, seed. */
export async function resetDatabase() {
  const ds = new DataSource({ ...buildTypeOrmOptions(), logging: false });
  await ds.initialize();
  await ds.query('DROP SCHEMA IF EXISTS public CASCADE');
  await ds.query('DROP SCHEMA IF EXISTS pgboss CASCADE');
  await ds.query('CREATE SCHEMA public');
  await ds.runMigrations();
  await seed(ds);
  await ds.destroy();
}

export interface TestContext {
  app: INestApplication;
  http: () => ReturnType<typeof request>;
  db: DataSource;
  razorpay: FakeRazorpay;
  storage: FakeStorage;
  settings: SettingsService;
}

export async function createTestApp(): Promise<TestContext> {
  await resetDatabase();
  const razorpay = new FakeRazorpay();
  const storage = new FakeStorage();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(GoogleVerifier)
    .useValue(fakeGoogle)
    .overrideProvider(RazorpayGateway)
    .useValue(razorpay)
    .overrideProvider(ObjectStorage)
    .useValue(storage)
    .compile();
  moduleRef.useLogger(['error']);
  Logger.overrideLogger(['error']);
  const app = moduleRef.createNestApplication({ rawBody: true });
  configureApp(app);
  if (process.env.RECORD_API_EXAMPLES) app.useGlobalInterceptors(new ExampleRecorder(process.env.RECORD_API_EXAMPLES));
  await app.init();
  return {
    app,
    http: () => request(app.getHttpServer()),
    db: app.get(DataSource),
    razorpay,
    storage,
    settings: app.get(SettingsService),
  };
}

let phoneCounter = 100000;
/** A unique valid Indian mobile per call. */
export const nextPhone = () => `98${String(phoneCounter++).padStart(8, '0')}`;

export interface Session {
  userId: string;
  phone: string;
  accessToken: string;
  refreshToken: string;
  auth: { Authorization: string };
}

const API = '/api/v1';
export const api = (path: string) => `${API}${path}`;

export async function loginWithPhone(ctx: TestContext, phone = nextPhone()): Promise<Session> {
  const sent = await ctx.http().post(api('/auth/otp/send')).send({ phone }).expect(200);
  const res = await ctx.http().post(api('/auth/otp/verify')).send({ phone, code: sent.body.devCode, deviceId: `device-${phone}` }).expect(200);
  return toSession(res.body, phone);
}

export async function refresh(ctx: TestContext, s: Session): Promise<Session> {
  const res = await ctx.http().post(api('/auth/refresh')).send({ refreshToken: s.refreshToken }).expect(200);
  return toSession(res.body, s.phone);
}

function toSession(body: { user: { id: string }; tokens: { accessToken: string; refreshToken: string } }, phone: string): Session {
  return {
    userId: body.user.id,
    phone,
    accessToken: body.tokens.accessToken,
    refreshToken: body.tokens.refreshToken,
    auth: { Authorization: `Bearer ${body.tokens.accessToken}` },
  };
}

/** Log in, pick a role, refresh so the token carries it. */
export async function loginAs(ctx: TestContext, role: 'customer' | 'worker', name?: string): Promise<Session> {
  let s = await loginWithPhone(ctx);
  if (name) await ctx.http().patch(api('/me')).set(s.auth).send({ name }).expect(200);
  await ctx.http().post(api('/me/roles')).set(s.auth).send({ role }).expect(201);
  s = await refresh(ctx, s);
  return s;
}

export async function superAdmin(ctx: TestContext): Promise<Session> {
  await clearOtpCooldown(ctx, '9000000001');
  return loginWithPhone(ctx, '9000000001');
}

/** Gives a user staff roles through the real super-admin endpoint, then logs them in again. */
export async function staff(ctx: TestContext, roles: string[]): Promise<Session> {
  const admin = await superAdmin(ctx);
  const s = await loginWithPhone(ctx);
  await ctx.http().put(api(`/admin/users/${s.userId}/roles`)).set(admin.auth).send({ roles }).expect(200);
  // Role changes end all sessions; log in again (skipping the 30s OTP resend cooldown in tests).
  await clearOtpCooldown(ctx, s.phone);
  return loginWithPhone(ctx, s.phone);
}

export async function clearOtpCooldown(ctx: TestContext, phone: string) {
  await ctx.db.query(`DELETE FROM otp_requests WHERE phone = $1`, [`+91${phone.replace(/^\+?91/, '').slice(-10)}`]);
}

export async function ids(ctx: TestContext) {
  const [plumber] = await ctx.db.query(`SELECT id FROM skills WHERE slug = 'plumber'`);
  const [painter] = await ctx.db.query(`SELECT id FROM skills WHERE slug = 'painter'`);
  const [vaishali] = await ctx.db.query(`SELECT a.id, a.city_id FROM areas a JOIN cities c ON c.id = a.city_id WHERE c.name_en = 'Ajmer' AND a.name_en = 'Vaishali Nagar'`);
  const [panchsheel] = await ctx.db.query(`SELECT a.id FROM areas a JOIN cities c ON c.id = a.city_id WHERE c.name_en = 'Ajmer' AND a.name_en = 'Panchsheel Nagar'`);
  const [agreement] = await ctx.db.query(`SELECT id FROM agreements WHERE type = 'worker_partner' AND language = 'hi' AND is_current`);
  return {
    plumberId: plumber.id as number,
    painterId: painter.id as number,
    vaishaliId: vaishali.id as number,
    ajmerCityId: vaishali.city_id as number,
    panchsheelId: panchsheel.id as number,
    agreementId: agreement.id as string,
  };
}

/** Runs the full worker onboarding until the profile is listed in search. */
export async function onboardWorker(
  ctx: TestContext,
  opts: { name: string; skillIds: number[]; areaId: number; agreementId: string },
): Promise<Session> {
  const w = await loginAs(ctx, 'worker', opts.name);
  await ctx.http().put(api('/workers/me/skills')).set(w.auth).send({ skillIds: opts.skillIds }).expect(200);
  await ctx.http().put(api('/workers/me/profile')).set(w.auth).send({ experienceBand: '5-10', areaId: opts.areaId, travelRadiusKm: 10 }).expect(200);
  await ctx.http().post(api(`/agreements/${opts.agreementId}/accept`)).set(w.auth).expect(201);
  await ctx.http().put(api('/me/consents')).set(w.auth).send({ consents: [{ purpose: 'show_phone', granted: true }] }).expect(200);
  return w;
}

/** Moves a lead back in time so it falls inside the 24h–30d review window. */
export async function ageLead(ctx: TestContext, leadId: string, hours = 25) {
  await ctx.db.query(`UPDATE contact_leads SET revealed_at = now() - make_interval(hours => $2) WHERE id = $1`, [leadId, hours]);
}

export const signWebhook = (body: string, secret: string) => createHmac('sha256', secret).update(body).digest('hex');
