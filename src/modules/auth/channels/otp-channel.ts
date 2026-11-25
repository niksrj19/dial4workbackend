import { Injectable, Logger } from '@nestjs/common';
import { WhatsAppClient } from '../../notifications/channels/whatsapp.client';
import { NotificationsService } from '../../notifications/notifications.service';

/** How an OTP reaches the person. Swap implementations without touching auth logic. */
export interface OtpChannel {
  readonly name: 'console' | 'whatsapp';
  /** Returns `devCode` only for the console channel (local development / tests). */
  send(phoneE164: string, code: string): Promise<{ devCode?: string }>;
}

export const OTP_CHANNEL = Symbol('OTP_CHANNEL');

/** Development only: logs the code and returns it to the caller. Refused in production by env validation. */
@Injectable()
export class ConsoleOtpChannel implements OtpChannel {
  readonly name = 'console' as const;
  private readonly logger = new Logger('OTP');

  async send(phone: string, code: string) {
    this.logger.log(`OTP for ${phone}: ${code}`);
    return { devCode: code };
  }
}

@Injectable()
export class WhatsAppOtpChannel implements OtpChannel {
  readonly name = 'whatsapp' as const;

  constructor(
    private readonly whatsapp: WhatsAppClient,
    private readonly notifications: NotificationsService,
  ) {}

  async send(phone: string, code: string) {
    try {
      const { messageId } = await this.whatsapp.sendOtpTemplate(phone, code);
      await this.notifications.logMessage({ channel: 'whatsapp', recipient: phone, template: 'otp', status: 'sent', providerRef: messageId });
      return {};
    } catch (err) {
      await this.notifications.logMessage({ channel: 'whatsapp', recipient: phone, template: 'otp', status: 'failed', error: String(err) });
      throw err;
    }
  }
}
