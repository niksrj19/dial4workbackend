import { DeleteObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { existsSync } from 'fs';

/**
 * Checks the Cloudflare R2 setup step by step, the same way a profile photo upload works,
 * and stops at the first step that fails with what to fix. Uploads one tiny test file and deletes it.
 *
 *   local:      npm run storage:test                     (checks CORS for http://localhost:3001)
 *               npm run storage:test -- https://www.dial4work.com
 *   production: docker compose exec api npm run storage:test:prod -- https://www.dial4work.com
 *
 * Prints which settings are present, never the secret itself.
 */
if (existsSync('.env')) process.loadEnvFile('.env');

const env = (k: string) => (process.env[k] ?? '').trim();
const ok = (msg: string) => console.log(`  OK   ${msg}`);
class StepFailed extends Error {}
const fail = (msg: string, fix: string): never => {
  console.log(`  FAIL ${msg}`);
  console.log(`       Fix: ${fix}`);
  throw new StepFailed(msg); // lets the test file be cleaned up before exiting
};

async function main() {
  const origin = (process.argv[2] ?? 'http://localhost:3001').replace(/\/+$/, '');
  const accountId = env('R2_ACCOUNT_ID');
  const accessKeyId = env('R2_ACCESS_KEY_ID');
  const secret = env('R2_SECRET_ACCESS_KEY');
  const bucket = env('R2_BUCKET');
  const publicBase = env('R2_PUBLIC_BASE_URL').replace(/\/+$/, '');

  console.log('1. Settings (all 5 are required, or uploads stay switched off)');
  const show = (k: string, v: string, secretValue = false) =>
    console.log(`  ${v ? 'set ' : 'MISSING'} ${k}${v ? (secretValue ? ` (${v.length} characters)` : ` = ${v}`) : ''}`);
  show('R2_ACCOUNT_ID', accountId);
  show('R2_ACCESS_KEY_ID', accessKeyId, true);
  show('R2_SECRET_ACCESS_KEY', secret, true);
  show('R2_BUCKET', bucket);
  show('R2_PUBLIC_BASE_URL', publicBase);
  if (!accountId || !accessKeyId || !secret || !bucket || !publicBase) {
    fail('a setting is missing', 'add it to the backend .env (or api.env on the server) and restart the API.');
  }
  if (!/^[a-f0-9]{32}$/.test(accountId)) {
    fail('R2_ACCOUNT_ID does not look like a Cloudflare account id (32 hex characters)', 'copy the Account ID from the R2 overview page (right side), not the token id or the bucket name.');
  }
  if (accessKeyId.length !== 32 || secret.length !== 64) {
    fail(
      `key lengths look wrong (access key ${accessKeyId.length}, secret ${secret.length}; R2 uses 32 and 64)`,
      'create an R2 API token (R2 → Manage R2 API Tokens) and use its "Access Key ID" and "Secret Access Key" — not the Cloudflare API token value.',
    );
  }
  if (!/^https:\/\//.test(publicBase) || publicBase.includes('r2.cloudflarestorage.com')) {
    fail(
      'R2_PUBLIC_BASE_URL must be the PUBLIC address of the bucket',
      'use the bucket\'s public r2.dev URL (bucket → Settings → Public access) or your custom domain, e.g. https://pub-xxxx.r2.dev — not the S3 API endpoint.',
    );
  }
  ok('settings look right');

  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey: secret },
  });

  console.log('2. Keys and bucket');
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    ok(`the keys can open bucket "${bucket}"`);
  } catch (err) {
    const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 404) fail(`bucket "${bucket}" not found in this account`, 'check R2_BUCKET is the exact bucket name, and R2_ACCOUNT_ID is the account that owns it.');
    if (status === 401 || status === 403) fail('the keys were refused', 'the token needs "Object Read & Write" for this bucket; check the access key and secret were copied fully (no spaces or quotes).');
    fail(`could not reach R2: ${(err as Error).message}`, 'check the account id and the internet connection.');
  }

  const key = `profile-photos/_storage-test/${Date.now()}.jpg`;
  const body = Buffer.from([0xff, 0xd8, 0xff, 0xd9]); // smallest valid JPEG markers
  console.log('3. Upload with a signed URL (what the browser does)');
  const url = await getSignedUrl(
    client,
    new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: 'image/jpeg', ContentLength: body.length }),
    { expiresIn: 300, signableHeaders: new Set(['content-type', 'content-length']) },
  );
  const put = await fetch(url, { method: 'PUT', body, headers: { 'Content-Type': 'image/jpeg' } });
  if (!put.ok) fail(`upload refused (${put.status}): ${(await put.text()).slice(0, 200)}`, 'the token needs write permission ("Object Read & Write") on this bucket.');
  ok('test file uploaded');

  try {
    console.log(`4. CORS: may the website ${origin} upload from the browser?`);
    const pre = await fetch(url, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' },
    });
    const allowOrigin = pre.headers.get('access-control-allow-origin');
    if (!pre.ok || !(allowOrigin === '*' || allowOrigin === origin)) {
      fail(
        `the bucket does not allow uploads from ${origin} (status ${pre.status}, allow-origin: ${allowOrigin ?? 'none'})`,
        `bucket → Settings → CORS policy: allow origin ${origin} (and https://www.dial4work.com), methods PUT and GET, header Content-Type. See the policy below.`,
      );
    }
    ok(`browser uploads from ${origin} are allowed`);

    console.log('5. Public address (how customers see the photo)');
    const pub = await fetch(`${publicBase}/${key}`);
    if (!pub.ok) {
      fail(
        `${publicBase}/${key} answered ${pub.status}`,
        'turn on public access for the bucket (Settings → Public Development URL, or connect a custom domain) and set R2_PUBLIC_BASE_URL to that address.',
      );
    }
    ok('the photo opens from the public address');
    console.log(`\nAll good. In the frontend .env set NEXT_PUBLIC_MEDIA_HOST=${new URL(publicBase).hostname} so photos show on the site.`);
  } finally {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined);
  }
}

main().catch((err: unknown) => {
  if (!(err instanceof StepFailed)) console.error('\nFailed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
