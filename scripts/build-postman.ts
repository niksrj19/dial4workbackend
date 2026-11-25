/**
 * Generates postman/skills-marketplace.postman_collection.json.
 * Run: npm run postman
 *
 * The collection is a runnable story: requests save ids/tokens into collection variables,
 * so "Run collection" walks through worker onboarding → customer search → reveal → admin.
 * Login uses the console OTP channel (devCode in the response) — local/dev only.
 * Phone OTP login is a dev/testing switch: the API needs PHONE_LOGIN_ENABLED=true (refused in production).
 * Real users sign in with Google and verify their phone once.
 */
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

type Auth = 'none' | 'worker' | 'customer' | 'admin';
interface Req {
  name: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  path: string;
  auth?: Auth;
  body?: unknown;
  query?: Record<string, string>;
  description?: string;
  prerequest?: string[];
  tests?: string[];
}

const ok = (code = 200) => [`pm.test('status ${code}', () => pm.response.to.have.status(${code}));`];
const save = (variable: string, expr: string) => `pm.collectionVariables.set('${variable}', ${expr});`;
const json = 'const body = pm.response.json();';

/** Numeric ids must be sent as numbers: un-quote their placeholders after stringifying. */
const NUMERIC_VARS = ['plumberSkillId', 'painterSkillId', 'stateId', 'cityId', 'areaId'];
const rawJson = (body: unknown) =>
  NUMERIC_VARS.reduce((s, v) => s.split(`"{{${v}}}"`).join(`{{${v}}}`), JSON.stringify(body, null, 2));

function item(r: Req) {
  const tokenVar = r.auth && r.auth !== 'none' ? `{{${r.auth}AccessToken}}` : null;
  const url = {
    raw: `{{baseUrl}}${r.path}${r.query ? '?' + new URLSearchParams(r.query).toString() : ''}`,
    host: ['{{baseUrl}}'],
    path: r.path.split('/').filter(Boolean),
    ...(r.query ? { query: Object.entries(r.query).map(([key, value]) => ({ key, value })) } : {}),
  };
  const event = [];
  if (r.prerequest) event.push({ listen: 'prerequest', script: { type: 'text/javascript', exec: r.prerequest } });
  if (r.tests) event.push({ listen: 'test', script: { type: 'text/javascript', exec: r.tests } });
  return {
    name: r.name,
    event,
    request: {
      method: r.method,
      description: r.description,
      header: [
        { key: 'Content-Type', value: 'application/json' },
        { key: 'x-lang', value: '{{lang}}' },
      ],
      auth: tokenVar ? { type: 'bearer', bearer: [{ key: 'token', value: tokenVar, type: 'string' }] } : { type: 'noauth' },
      ...(r.body !== undefined ? { body: { mode: 'raw', raw: rawJson(r.body), options: { raw: { language: 'json' } } } } : {}),
      url,
    },
  };
}

const randomPhone = (variable: string) => [
  `const n = '9' + Math.floor(100000000 + Math.random() * 899999999);`,
  save(variable, 'n'),
];

const loginFolder = (who: 'worker' | 'customer', role: 'worker' | 'customer', name: string): Req[] => [
  {
    name: `Send OTP (${who})`,
    method: 'POST',
    path: '/auth/otp/send',
    body: { phone: `{{${who}Phone}}` },
    prerequest: randomPhone(`${who}Phone`),
    tests: [...ok(), json, save(`${who}Otp`, 'body.devCode')],
    description: 'Dev/testing login (needs PHONE_LOGIN_ENABLED=true; refused in production). With OTP_CHANNEL=console the code comes back as devCode.',
  },
  {
    name: `Verify OTP (${who})`,
    method: 'POST',
    path: '/auth/otp/verify',
    body: { phone: `{{${who}Phone}}`, code: `{{${who}Otp}}`, deviceId: `postman-${who}-device` },
    tests: [...ok(), json, save(`${who}AccessToken`, 'body.tokens.accessToken'), save(`${who}RefreshToken`, 'body.tokens.refreshToken'), save(`${who}Id`, 'body.user.id')],
  },
  { name: `Set name (${who})`, method: 'PATCH', path: '/me', auth: who, body: { name, preferredLanguage: 'hi' }, tests: ok() },
  { name: `Choose role: ${role}`, method: 'POST', path: '/me/roles', auth: who, body: { role }, tests: ok(201) },
  {
    name: `Refresh token (${who}) — picks up the new role`,
    method: 'POST',
    path: '/auth/refresh',
    body: { refreshToken: `{{${who}RefreshToken}}` },
    tests: [...ok(), json, save(`${who}AccessToken`, 'body.tokens.accessToken'), save(`${who}RefreshToken`, 'body.tokens.refreshToken')],
  },
];

const folders: { name: string; description: string; items: Req[] }[] = [
  {
    name: '0. Public: health, config, catalog, locations',
    description: 'No login needed. Saves ids used by later requests.',
    items: [
      { name: 'Health', method: 'GET', path: '/health', tests: ok() },
      { name: 'App config (feature flags)', method: 'GET', path: '/config', tests: ok() },
      {
        name: 'Categories with skills',
        method: 'GET',
        path: '/categories',
        tests: [...ok(), json, `const skills = body.flatMap(c => c.skills);`, save('plumberSkillId', "skills.find(s => s.slug === 'plumber').id"), save('painterSkillId', "skills.find(s => s.slug === 'painter').id")],
      },
      { name: 'Skill suggestions ("nal")', method: 'GET', path: '/skills/suggest', query: { q: 'nal' }, tests: ok() },
      { name: 'States', method: 'GET', path: '/locations/states', tests: [...ok(), json, save('stateId', "body.find(s => s.code === 'RJ').id")] },
      { name: 'Cities of state', method: 'GET', path: '/locations/states/{{stateId}}/cities', tests: [...ok(), json, save('cityId', "body.find(c => c.nameEn === 'Ajmer').id")] },
      { name: 'Areas of city', method: 'GET', path: '/locations/cities/{{cityId}}/areas', tests: [...ok(), json, save('areaId', "body.find(a => a.nameEn === 'Vaishali Nagar').id")] },
      {
        name: 'Current worker agreement (Hindi)',
        method: 'GET',
        path: '/agreements/current',
        query: { type: 'worker_partner', lang: 'hi' },
        tests: [...ok(), json, save('agreementId', 'body.id')],
      },
    ],
  },
  {
    name: '1. Worker: login + onboarding',
    description: 'WhatsApp OTP login, then the 5 onboarding steps. After the consent call the worker is listed in search.',
    items: [
      ...loginFolder('worker', 'worker', 'Ramesh Kumar'),
      { name: 'Referral: how did you hear about us', method: 'POST', path: '/me/referral', auth: 'worker', body: { channel: 'whatsapp' }, tests: ok(201), description: 'Or send { "code": "RAMESH7K2" } from a share link.' },
      {
        name: 'Photo step 1: get upload URL (R2)',
        method: 'POST',
        path: '/me/photo/upload-url',
        auth: 'worker',
        body: { contentType: 'image/jpeg', sizeBytes: 180000 },
        tests: [`pm.test('201, or 503 when R2 is not configured', () => pm.expect([201, 503]).to.include(pm.response.code));`, `if (pm.response.code === 201) { ${save('photoKey', 'pm.response.json().key')} }`],
        description: 'Then PUT the image bytes to uploadUrl with the returned headers (not possible from Postman runner), and call PUT /me/photo { key }.',
      },
      { name: 'My profile + checklist', method: 'GET', path: '/workers/me/profile', auth: 'worker', tests: ok() },
      { name: 'Step 2: skills', method: 'PUT', path: '/workers/me/skills', auth: 'worker', body: { skillIds: ['{{plumberSkillId}}'] }, tests: ok() },
      { name: 'Step 3+4: experience + work area', method: 'PUT', path: '/workers/me/profile', auth: 'worker', body: { experienceBand: '5-10', areaId: '{{areaId}}', travelRadiusKm: 10 }, tests: ok() },
      { name: 'Step 5a: accept agreement', method: 'POST', path: '/agreements/{{agreementId}}/accept', auth: 'worker', tests: ok(201) },
      {
        name: 'Step 5b: consents (show phone)',
        method: 'PUT',
        path: '/me/consents',
        auth: 'worker',
        body: { consents: [{ purpose: 'show_phone', granted: true }, { purpose: 'show_photo', granted: false }] },
        tests: ok(),
      },
      { name: 'Profile is now listed', method: 'GET', path: '/workers/me/profile', auth: 'worker', tests: [...ok(), json, `pm.test('listed', () => pm.expect(body.isListed).to.eql(true));`] },
      { name: 'Availability toggle', method: 'PATCH', path: '/workers/me/availability', auth: 'worker', body: { isAvailable: true }, tests: ok() },
      { name: 'My referral code', method: 'GET', path: '/workers/me/referral', auth: 'worker', tests: [...ok(), json, save('workerReferralCode', 'body.code')] },
      { name: 'This week stats', method: 'GET', path: '/workers/me/stats', auth: 'worker', tests: ok() },
    ],
  },
  {
    name: '2. Customer: search → reveal → outcome',
    description: 'Search works logged out; revealing a number needs a customer login.',
    items: [
      { name: 'Search plumbers in Vaishali Nagar (logged out)', method: 'GET', path: '/search/workers', query: { skillId: '{{plumberSkillId}}', areaId: '{{areaId}}' }, tests: ok() },
      { name: 'Search by Hindi text "नल" in city', method: 'GET', path: '/search/workers', query: { q: 'नल', cityId: '{{cityId}}', sort: 'rating' }, tests: ok() },
      { name: 'Public worker profile (no phone)', method: 'GET', path: '/workers/{{workerId}}', tests: ok() },
      ...loginFolder('customer', 'customer', 'Suresh Agarwal'),
      { name: 'App events batch', method: 'POST', path: '/events', auth: 'customer', body: { lang: 'hi', events: [{ name: 'worker_profile_viewed', workerId: '{{workerId}}', skillId: '{{plumberSkillId}}' }] }, tests: ok(202) },
      {
        name: 'Show number (reveal)',
        method: 'POST',
        path: '/workers/{{workerId}}/reveal',
        auth: 'customer',
        body: { skillId: '{{plumberSkillId}}', areaId: '{{areaId}}' },
        tests: [...ok(), json, save('leadId', 'body.leadId')],
      },
      { name: 'My contacts', method: 'GET', path: '/leads/mine', auth: 'customer', tests: ok() },
      { name: 'Outcome: hired', method: 'POST', path: '/leads/{{leadId}}/outcome', auth: 'customer', body: { outcome: 'hired' }, tests: ok() },
      {
        name: 'Rate worker (works 24h–30d after reveal)',
        method: 'POST',
        path: '/leads/{{leadId}}/review',
        auth: 'customer',
        body: { stars: 5, tags: ['on_time', 'good_work'], comment: 'बहुत अच्छा काम' },
        tests: [`pm.test('201 or REVIEW_WINDOW (lead is younger than 24h)', () => pm.expect([201, 400]).to.include(pm.response.code));`],
        description: 'Right after the reveal this returns REVIEW_WINDOW. That is the intended rule.',
      },
      { name: 'Notifications', method: 'GET', path: '/me/notifications', auth: 'customer', tests: ok() },
    ],
  },
  {
    name: '3. Worker: leads & reviews',
    description: '',
    items: [
      { name: 'My leads', method: 'GET', path: '/workers/me/leads', auth: 'worker', query: { status: 'pending' }, tests: ok() },
      { name: 'Confirm job done', method: 'POST', path: '/leads/{{leadId}}/confirm', auth: 'worker', body: { didJob: true }, tests: ok() },
      { name: 'Public reviews of worker', method: 'GET', path: '/workers/{{workerId}}/reviews', tests: ok() },
      { name: 'Subscription (payments off)', method: 'GET', path: '/workers/me/subscription', auth: 'worker', tests: ok() },
      { name: 'Plans (403 while payments are off)', method: 'GET', path: '/plans', auth: 'worker', tests: ok(403) },
    ],
  },
  {
    name: '4. Admin (super admin from SUPER_ADMIN_PHONES)',
    description: 'Log in with the phone in SUPER_ADMIN_PHONES (default 9999999999).',
    items: [
      { name: 'Send OTP (admin)', method: 'POST', path: '/auth/otp/send', body: { phone: '{{adminPhone}}' }, tests: [...ok(), json, save('adminOtp', 'body.devCode')] },
      { name: 'Verify OTP (admin)', method: 'POST', path: '/auth/otp/verify', body: { phone: '{{adminPhone}}', code: '{{adminOtp}}' }, tests: [...ok(), json, save('adminAccessToken', 'body.tokens.accessToken')] },
      { name: 'Settings', method: 'GET', path: '/admin/settings', auth: 'admin', tests: ok() },
      { name: 'Change reveal limit', method: 'PUT', path: '/admin/settings/reveal_daily_limit', auth: 'admin', body: { value: 25 }, tests: ok() },
      { name: 'Razorpay keys status (masked)', method: 'GET', path: '/admin/integrations/razorpay', auth: 'admin', tests: ok() },
      {
        name: 'Save Razorpay TEST keys (example values)',
        method: 'PUT',
        path: '/admin/integrations/razorpay/test',
        auth: 'admin',
        body: { keyId: 'rzp_test_xxxxxxxx', keySecret: 'replace-with-real-secret', webhookSecret: 'replace-with-webhook-secret' },
        tests: ok(),
        description: 'Encrypted with SECRETS_MASTER_KEY. Payments stay off until payments_enabled=true.',
      },
      { name: 'Users (workers)', method: 'GET', path: '/admin/users', auth: 'admin', query: { role: 'worker' }, tests: ok() },
      { name: 'Lead explorer', method: 'GET', path: '/admin/leads', auth: 'admin', tests: ok() },
      { name: 'Review reports queue', method: 'GET', path: '/admin/reviews/reports', auth: 'admin', query: { status: 'open' }, tests: ok() },
      { name: 'Create campaign referral code', method: 'POST', path: '/admin/referral-codes', auth: 'admin', body: { code: 'POSTER-{{$randomInt}}', type: 'campaign', channel: 'poster', label: 'Market posters' }, tests: ok(201) },
      { name: 'Referral codes with numbers', method: 'GET', path: '/admin/referral-codes', auth: 'admin', tests: ok() },
      { name: 'Recompute analytics (today)', method: 'POST', path: '/admin/analytics/rollup', auth: 'admin', body: {}, tests: ok() },
      { name: 'Analytics overview', method: 'GET', path: '/admin/analytics/overview', auth: 'admin', tests: ok() },
      { name: 'Funnel', method: 'GET', path: '/admin/analytics/funnel', auth: 'admin', tests: ok() },
      { name: 'Search terms (zero results)', method: 'GET', path: '/admin/analytics/search-terms', auth: 'admin', query: { zeroOnly: 'true' }, tests: ok() },
      { name: 'Area demand (where to recruit)', method: 'GET', path: '/admin/analytics/area-demand', auth: 'admin', tests: ok() },
      { name: 'Acquisition / referrals report', method: 'GET', path: '/admin/analytics/referrals', auth: 'admin', tests: ok() },
      { name: 'Dashboard: summary vs previous period', method: 'GET', path: '/admin/analytics/summary', auth: 'admin', tests: ok() },
      { name: 'Dashboard: daily trend', method: 'GET', path: '/admin/analytics/trend', auth: 'admin', tests: ok() },
      { name: 'Dashboard: demand vs supply by skill & category', method: 'GET', path: '/admin/analytics/skills', auth: 'admin', tests: ok() },
      { name: 'Dashboard: workers getting most calls', method: 'GET', path: '/admin/analytics/top-workers', auth: 'admin', query: { sort: 'reveals', limit: '10' }, tests: ok() },
      { name: 'Dashboard: cities', method: 'GET', path: '/admin/analytics/cities', auth: 'admin', tests: ok() },
      { name: 'Dashboard: most active areas', method: 'GET', path: '/admin/analytics/areas', auth: 'admin', tests: ok() },
      { name: 'Dashboard: busiest hours', method: 'GET', path: '/admin/analytics/peak-hours', auth: 'admin', tests: ok() },
      { name: 'Fraud signals', method: 'GET', path: '/admin/fraud-signals', auth: 'admin', tests: ok() },
      { name: 'Audit log', method: 'GET', path: '/admin/audit-log', auth: 'admin', tests: ok() },
    ],
  },
];


const collection = {
  info: {
    name: 'Skills Marketplace API',
    description: 'Run the folders in order (or "Run collection"). Requires OTP_CHANNEL=console for automatic OTP codes.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'baseUrl', value: 'http://localhost:3000/api/v1' },
    { key: 'lang', value: 'hi' },
    { key: 'adminPhone', value: '9999999999' },
    ...['workerPhone', 'workerOtp', 'workerAccessToken', 'workerRefreshToken', 'workerId', 'customerPhone', 'customerOtp', 'customerAccessToken', 'customerRefreshToken', 'customerId', 'adminOtp', 'adminAccessToken', 'plumberSkillId', 'painterSkillId', 'stateId', 'cityId', 'areaId', 'agreementId', 'leadId', 'workerReferralCode', 'photoKey'].map((key) => ({ key, value: '' })),
  ],
  item: folders.map((f) => ({ name: f.name, description: f.description, item: f.items.map(item) })),
};

const outDir = join(__dirname, '..', 'postman');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'skills-marketplace.postman_collection.json'), JSON.stringify(collection, null, 2));
console.log(`Wrote ${folders.reduce((n, f) => n + f.items.length, 0)} requests to postman/skills-marketplace.postman_collection.json`);
