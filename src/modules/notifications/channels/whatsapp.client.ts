import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../../config/configuration';

/**
 * Thin client for the WhatsApp Cloud API (Meta). Only used for authentication templates
 * (OTP) in phase 1. Template must be approved in the "Authentication" category.
 */
@Injectable()
export class WhatsAppClient {
  private readonly logger = new Logger(WhatsAppClient.name);

  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  async sendOtpTemplate(toE164: string, code: string): Promise<{ messageId: string }> {
    const { whatsappPhoneNumberId, whatsappAccessToken, whatsappTemplate } = this.config.get('otp', { infer: true });
    const res = await fetch(`https://graph.facebook.com/v21.0/${whatsappPhoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${whatsappAccessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toE164.replace('+', ''),
        type: 'template',
        template: {
          name: whatsappTemplate,
          language: { code: 'en' },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: code }] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
          ],
        },
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: unknown };
    if (!res.ok || !body.messages?.[0]?.id) {
      this.logger.warn(`WhatsApp send failed (${res.status}): ${JSON.stringify(body.error ?? body)}`);
      throw new Error(`whatsapp_send_failed_${res.status}`);
    }
    return { messageId: body.messages[0].id };
  }
}
