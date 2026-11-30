import { EmailConfig, EmailProvider } from '../modules/notifications/channels/email-transport';
/**
 * Typed view of the environment. Inject with `ConfigService<AppConfig, true>` and read
 * e.g. `config.get('auth.accessSecret', { infer: true })`.
 */
export interface AppConfig {
  env: 'development' | 'test' | 'production';
  port: number;
  apiPrefix: string;
  /** Public web/app URL used in share links (referrals). */
  publicAppUrl: string;
  /** Shared with the web app (Vercel): lets it pass the visitor's IP. Empty = never trusted. */
  internalApiSecret: string;
  corsOrigins: string[];
  db: { host: string; port: number; user: string; password: string; name: string };
  auth: {
    accessSecret: string;
    accessTtl: string;
    refreshSecret: string;
    refreshTtlDays: number;
    otpPepper: string;
    superAdminPhones: string[];
    /** Google emails that always get super_admin on login. */
    superAdminEmails: string[];
    /** Phone OTP as a login method. Off by default: users sign in with Google and verify their phone once. */
    phoneLoginEnabled: boolean;
    /**
     * WhatsApp OTP check of a user's number (before a worker is listed / a customer's first reveal).
     * Off for now: people type their number and it is used as is. Turn on with PHONE_VERIFICATION_ENABLED=true.
     */
    phoneVerificationEnabled: boolean;
    googleClientId: string;
    turnstileSecret: string;
  };
  otp: {
    channel: 'console' | 'whatsapp';
    whatsappPhoneNumberId: string;
    whatsappAccessToken: string;
    whatsappTemplate: string;
  };
  /** From .env only. keyId is public (Checkout); keySecret / webhookSecret stay in the API. */
  razorpay: { keyId: string; keySecret: string; webhookSecret: string; apiBase: string };
  storage: {
    r2AccountId: string;
    r2AccessKeyId: string;
    r2SecretAccessKey: string;
    r2Bucket: string;
    /** Public URL the bucket is served from (custom domain or r2.dev), no trailing slash. */
    r2PublicBaseUrl: string;
    maxUploadBytes: number;
  };
  email: EmailConfig;
  jobsEnabled: boolean;
  /**
   * The frontend's cache-clearing endpoint (https://www.dial4work.com/api/revalidate) and its
   * shared secret. Empty = the API only clears its own cache.
   */
  frontendRevalidate: { url: string; secret: string };
}

const list = (v?: string) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

function emailConfig(): EmailConfig {
  const env = process.env;
  const legacyGmail = !env.EMAIL_USER && !!env.GMAIL_USER;
  const provider = (env.EMAIL_PROVIDER || (legacyGmail ? 'gmail' : env.EMAIL_USER ? 'smtp' : 'none')) as EmailProvider;
  return {
    provider,
    user: env.EMAIL_USER || env.GMAIL_USER || '',
    password: env.EMAIL_PASSWORD || env.GMAIL_APP_PASSWORD || '',
    from: env.EMAIL_FROM ?? '',
    fromName: env.EMAIL_FROM_NAME ?? 'dial4work',
    host: env.SMTP_HOST ?? '',
    port: env.SMTP_PORT ? Number(env.SMTP_PORT) : null,
    secure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : null,
  };
}

export default (): AppConfig => ({
  env: (process.env.NODE_ENV as AppConfig['env']) ?? 'development',
  port: Number(process.env.PORT ?? 3000),
  apiPrefix: process.env.API_PREFIX ?? 'api/v1',
  publicAppUrl: process.env.PUBLIC_APP_URL ?? 'http://localhost:3001',
  internalApiSecret: process.env.INTERNAL_API_SECRET ?? '',
  corsOrigins: list(process.env.CORS_ORIGINS),
  db: {
    host: process.env.DB_HOST!,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER!,
    password: process.env.DB_PASSWORD ?? '',
    name: process.env.DB_NAME!,
  },
  auth: {
    accessSecret: process.env.JWT_ACCESS_SECRET!,
    accessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
    refreshSecret: process.env.JWT_REFRESH_SECRET!,
    refreshTtlDays: Number(process.env.JWT_REFRESH_TTL_DAYS ?? 90),
    otpPepper: process.env.OTP_PEPPER!,
    superAdminPhones: list(process.env.SUPER_ADMIN_PHONES),
    superAdminEmails: list(process.env.SUPER_ADMIN_EMAILS).map((e) => e.toLowerCase()),
    phoneLoginEnabled: process.env.PHONE_LOGIN_ENABLED === 'true',
    phoneVerificationEnabled: process.env.PHONE_VERIFICATION_ENABLED === 'true',
    googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
    turnstileSecret: process.env.TURNSTILE_SECRET ?? '',
  },
  otp: {
    channel: (process.env.OTP_CHANNEL as 'console' | 'whatsapp') ?? 'console',
    whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
    whatsappAccessToken: process.env.WHATSAPP_ACCESS_TOKEN ?? '',
    whatsappTemplate: process.env.WHATSAPP_OTP_TEMPLATE ?? 'login_otp',
  },
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID ?? '',
    keySecret: process.env.RAZORPAY_KEY_SECRET ?? '',
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? '',
    apiBase: process.env.RAZORPAY_API_BASE ?? 'https://api.razorpay.com/v1',
  },
  storage: {
    r2AccountId: process.env.R2_ACCOUNT_ID ?? '',
    r2AccessKeyId: process.env.R2_ACCESS_KEY_ID ?? '',
    r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? '',
    r2Bucket: process.env.R2_BUCKET ?? '',
    r2PublicBaseUrl: (process.env.R2_PUBLIC_BASE_URL ?? '').replace(/\/+$/, ''),
    maxUploadBytes: Number(process.env.MAX_UPLOAD_MB ?? 5) * 1024 * 1024,
  },
  email: emailConfig(),
  jobsEnabled: String(process.env.JOBS_ENABLED ?? 'true') === 'true',
  frontendRevalidate: { url: process.env.FRONTEND_REVALIDATE_URL ?? '', secret: process.env.REVALIDATE_SECRET ?? '' },
});
