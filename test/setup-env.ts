/** Environment for e2e tests: a separate database, no background jobs, console OTP. */
process.env.NODE_ENV = 'test';
process.env.DB_HOST = process.env.TEST_DB_HOST ?? process.env.DB_HOST ?? 'localhost';
process.env.DB_PORT = process.env.TEST_DB_PORT ?? process.env.DB_PORT ?? '5432';
process.env.DB_USER = process.env.TEST_DB_USER ?? process.env.DB_USER ?? 'postgres';
process.env.DB_PASSWORD = process.env.TEST_DB_PASSWORD ?? process.env.DB_PASSWORD ?? 'postgres';
process.env.DB_NAME = process.env.TEST_DB_NAME ?? 'marketplace_test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-that-is-long-enough-123';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-that-is-different-456';
process.env.OTP_PEPPER = 'test-pepper';
process.env.RAZORPAY_KEY_ID = 'rzp_test_FAKEKEY123';
process.env.RAZORPAY_KEY_SECRET = 'test-key-secret-123';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test-webhook-secret-123';
process.env.OTP_CHANNEL = 'console';
process.env.JOBS_ENABLED = 'false';
process.env.SUPER_ADMIN_PHONES = '+919000000001';
process.env.SUPER_ADMIN_EMAILS = 'boss@example.com';
// Tests create many users quickly, so phone login (a dev/testing switch) is on here.
process.env.PHONE_LOGIN_ENABLED = 'true';
// Existing suites cover the WhatsApp verification flow; phone-verification-off.e2e-spec switches it off.
process.env.PHONE_VERIFICATION_ENABLED = 'true';
process.env.GOOGLE_CLIENT_ID = 'test-client-id';
process.env.TURNSTILE_SECRET = '';
process.env.GMAIL_USER = '';
process.env.EMAIL_PROVIDER = 'none';
process.env.PUBLIC_APP_URL = 'https://app.example.test';
process.env.INTERNAL_API_SECRET = 'test-internal-secret-shared-with-the-web-app-1234';
