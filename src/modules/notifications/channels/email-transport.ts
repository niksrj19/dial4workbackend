import type SMTPTransport from 'nodemailer/lib/smtp-transport';

/**
 * Email providers. Adding one = one entry here (any SMTP service), or use `smtp` with your own
 * SMTP_HOST / SMTP_PORT. Switching provider is an .env change and a restart — no code change.
 */
export const EMAIL_PRESETS = {
  gmail: { host: 'smtp.gmail.com', port: 465, secure: true },
  hostinger: { host: 'smtp.hostinger.com', port: 465, secure: true },
} as const;

export type EmailProvider = 'none' | keyof typeof EMAIL_PRESETS | 'smtp';
export const EMAIL_PROVIDERS: EmailProvider[] = ['none', ...(Object.keys(EMAIL_PRESETS) as (keyof typeof EMAIL_PRESETS)[]), 'smtp'];

export interface EmailConfig {
  provider: EmailProvider;
  user: string;
  password: string;
  /** Address mail is sent from; defaults to `user`. */
  from: string;
  fromName: string;
  /** Optional overrides (required for `smtp`). */
  host: string;
  port: number | null;
  secure: boolean | null;
}

/** SMTP options for the chosen provider, or null for `none` (log only, nothing is sent). */
export function smtpOptions(c: EmailConfig): SMTPTransport.Options | null {
  if (c.provider === 'none') return null;
  const preset = c.provider === 'smtp' ? null : EMAIL_PRESETS[c.provider];
  const host = c.host || preset?.host;
  if (!host) throw new Error('SMTP_HOST is required when EMAIL_PROVIDER=smtp');
  const port = c.port ?? preset?.port ?? 587;
  // Port 465 = SSL from the start; 587/25 = STARTTLS (upgraded, and required below).
  const secure = c.secure ?? port === 465;
  return {
    host,
    port,
    secure,
    requireTLS: !secure,
    auth: { user: c.user, pass: c.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  };
}

/** "dial4work <admin@dial4work.com>" */
export function fromHeader(c: EmailConfig): string {
  const address = c.from || c.user;
  return c.fromName ? `"${c.fromName.replace(/"/g, '')}" <${address}>` : address;
}
