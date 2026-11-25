import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { hmacSha256, safeEqualHex } from '../../common/util/crypto';
import { RazorpayCredentials } from '../settings/integrations.service';

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
}

/** The only class that talks to Razorpay over HTTP. Replaced with a fake in tests. */
@Injectable()
export class RazorpayGateway {
  private readonly logger = new Logger(RazorpayGateway.name);

  async createOrder(creds: RazorpayCredentials, amountPaise: number, receipt: string, notes: Record<string, string>): Promise<RazorpayOrder> {
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt, notes }),
    }).catch(() => null);
    if (!res || !res.ok) {
      this.logger.warn(`Razorpay order failed: ${res?.status}`);
      throw new AppError('PAYMENT_GATEWAY_ERROR', HttpStatus.BAD_GATEWAY);
    }
    return (await res.json()) as RazorpayOrder;
  }

  /** Razorpay signs the raw request body with the webhook secret (HMAC-SHA256, hex). */
  verifyWebhookSignature(rawBody: Buffer, signature: string, webhookSecret: string): boolean {
    if (!signature || !/^[0-9a-f]+$/i.test(signature)) return false;
    return safeEqualHex(hmacSha256(webhookSecret, rawBody.toString('utf8')), signature);
  }
}
