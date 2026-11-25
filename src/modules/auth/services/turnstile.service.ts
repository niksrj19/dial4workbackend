import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../../config/configuration';

/**
 * Cloudflare Turnstile bot check before sending an OTP (protects the WhatsApp bill).
 * With no TURNSTILE_SECRET configured (local dev) the check is skipped.
 */
@Injectable()
export class TurnstileService {
  private readonly logger = new Logger(TurnstileService.name);
  private readonly secret: string;

  constructor(config: ConfigService<AppConfig, true>) {
    this.secret = config.get('auth.turnstileSecret', { infer: true });
  }

  async verify(token: string | undefined, ip?: string): Promise<boolean> {
    if (!this.secret) return true;
    if (!token) return false;
    try {
      const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret: this.secret, response: token, ...(ip ? { remoteip: ip } : {}) }),
      });
      const body = (await res.json()) as { success?: boolean };
      return body.success === true;
    } catch (err) {
      this.logger.warn(`Turnstile check failed: ${String(err)}`);
      return false;
    }
  }
}
