import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { AppError } from '../../../common/errors/app-error';
import { AppConfig } from '../../../config/configuration';

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string | null;
  picture: string | null;
}

/** Verifies a Google ID token from the web/app sign-in button. Overridden with a fake in tests. */
@Injectable()
export class GoogleVerifier {
  private readonly client = new OAuth2Client();
  private readonly clientId: string;

  constructor(config: ConfigService<AppConfig, true>) {
    this.clientId = config.get('auth.googleClientId', { infer: true });
  }

  async verify(idToken: string): Promise<GoogleProfile> {
    if (!this.clientId) throw new AppError('GOOGLE_TOKEN_INVALID', HttpStatus.UNAUTHORIZED, { reason: 'not_configured' });
    try {
      const ticket = await this.client.verifyIdToken({ idToken, audience: this.clientId });
      const p = ticket.getPayload();
      if (!p?.sub || !p.email || !p.email_verified) throw new Error('email_not_verified');
      return { sub: p.sub, email: p.email, name: p.name ?? null, picture: p.picture ?? null };
    } catch {
      throw new AppError('GOOGLE_TOKEN_INVALID', HttpStatus.UNAUTHORIZED);
    }
  }
}
