import { EMAIL_PROVIDERS } from '../modules/notifications/channels/email-transport';
import * as Joi from 'joi';

/** Fails fast at boot if a required environment variable is missing or malformed. */
export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().default(3000),
  API_PREFIX: Joi.string().default('api/v1'),
  PUBLIC_APP_URL: Joi.string().uri().default('http://localhost:3001'),
  INTERNAL_API_SECRET: Joi.string().min(32).allow('').default(''),
  CORS_ORIGINS: Joi.string().allow('').default(''),

  DB_HOST: Joi.string().required(),
  DB_PORT: Joi.number().default(5432),
  DB_USER: Joi.string().required(),
  DB_PASSWORD: Joi.string().allow('').required(),
  DB_NAME: Joi.string().required(),

  JWT_ACCESS_SECRET: Joi.string().min(32).required(),
  JWT_ACCESS_TTL: Joi.string().default('15m'),
  JWT_REFRESH_SECRET: Joi.string().min(32).required().invalid(Joi.ref('JWT_ACCESS_SECRET')).messages({
    'any.invalid': 'JWT_REFRESH_SECRET must be different from JWT_ACCESS_SECRET',
  }),
  JWT_REFRESH_TTL_DAYS: Joi.number().integer().min(1).default(90),
  OTP_PEPPER: Joi.string().min(8).required(),
  SUPER_ADMIN_PHONES: Joi.string().allow('').default(''),
  SUPER_ADMIN_EMAILS: Joi.string().allow('').default(''),
  PHONE_LOGIN_ENABLED: Joi.string().valid('true', 'false').default('false'),
  /** One-time WhatsApp check of a user's number. Off until we have enough users to justify the cost. */
  PHONE_VERIFICATION_ENABLED: Joi.string().valid('true', 'false').default('false'),

  OTP_CHANNEL: Joi.string().valid('console', 'whatsapp').default('console'),
  WHATSAPP_PHONE_NUMBER_ID: Joi.string().allow('').default(''),
  WHATSAPP_ACCESS_TOKEN: Joi.string().allow('').default(''),
  WHATSAPP_OTP_TEMPLATE: Joi.string().default('login_otp'),

  GOOGLE_CLIENT_ID: Joi.string().allow('').default(''),
  TURNSTILE_SECRET: Joi.string().allow('').default(''),

  /**
   * Razorpay — from the environment only (never the database or the admin panel).
   * The key id may be shown to browsers (Checkout needs it); the two secrets never leave the API.
   */
  RAZORPAY_KEY_ID: Joi.string().pattern(/^rzp_(test|live)_[A-Za-z0-9]+$/).allow('').default(''),
  RAZORPAY_KEY_SECRET: Joi.string().min(8).allow('').default(''),
  /** Set the same value on the webhook in the Razorpay dashboard. Empty = webhooks refused. */
  RAZORPAY_WEBHOOK_SECRET: Joi.string().min(8).allow('').default(''),
  /** Only for tests / a local stand-in. */
  RAZORPAY_API_BASE: Joi.string().uri({ scheme: ['http', 'https'] }).default('https://api.razorpay.com/v1'),

  R2_ACCOUNT_ID: Joi.string().allow('').default(''),
  R2_ACCESS_KEY_ID: Joi.string().allow('').default(''),
  R2_SECRET_ACCESS_KEY: Joi.string().allow('').default(''),
  R2_BUCKET: Joi.string().allow('').default(''),
  R2_PUBLIC_BASE_URL: Joi.string().uri().allow('').default(''),
  MAX_UPLOAD_MB: Joi.number().min(1).max(20).default(5),

  /**
   * Email: none (log only) | gmail | hostinger | smtp (any other SMTP service, with SMTP_HOST).
   * Empty = gmail if the old GMAIL_* settings are present, otherwise none.
   */
  EMAIL_PROVIDER: Joi.string().valid('', ...EMAIL_PROVIDERS).default(''),
  EMAIL_USER: Joi.string().allow('').default(''),
  EMAIL_PASSWORD: Joi.string().allow('').default(''),
  EMAIL_FROM: Joi.string().email().allow('').default(''),
  EMAIL_FROM_NAME: Joi.string().max(60).allow('').default('dial4work'),
  SMTP_HOST: Joi.string().hostname().allow('').default(''),
  SMTP_PORT: Joi.number().port().allow('').default(''),
  SMTP_SECURE: Joi.boolean().allow('').default(''),
  // Old Gmail-only settings, still read when EMAIL_* are not set.
  GMAIL_USER: Joi.string().allow('').default(''),
  GMAIL_APP_PASSWORD: Joi.string().allow('').default(''),

  JOBS_ENABLED: Joi.boolean().default(true),

  /** e.g. https://www.dial4work.com/api/revalidate — same REVALIDATE_SECRET as on Vercel. */
  FRONTEND_REVALIDATE_URL: Joi.string().uri({ scheme: ['http', 'https'] }).allow('').default(''),
  REVALIDATE_SECRET: Joi.string().min(16).allow('').default(''),
})
  // The console OTP channel returns the code in the API response: never allow it in production.
  .custom((value, helpers) => {
    if (value.NODE_ENV === 'production' && value.PHONE_LOGIN_ENABLED === 'true') {
      return helpers.message({ custom: 'PHONE_LOGIN_ENABLED=true is a development/testing switch and is not allowed in production (users sign in with Google)' });
    }
    if (value.NODE_ENV === 'production' && value.OTP_CHANNEL === 'console') {
      return helpers.message({ custom: 'OTP_CHANNEL=console is not allowed in production' });
    }
    return value;
  });
