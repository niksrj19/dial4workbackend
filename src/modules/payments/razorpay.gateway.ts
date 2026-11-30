import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppError } from '../../common/errors/app-error';
import { hmacSha256, safeEqualHex } from '../../common/util/crypto';
import type { AppConfig } from '../../config/configuration';

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
}

/** A payment attempt on an order, as Razorpay reports it. */
export interface RazorpayPayment {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  /** created → authorized → captured | failed | refunded */
  status: 'created' | 'authorized' | 'captured' | 'failed' | 'refunded';
  error_description?: string | null;
}

export interface RazorpayRefund {
  id: string;
  payment_id: string;
  amount: number;
  status: 'pending' | 'processed' | 'failed';
}

/** Network trouble or a 5xx: worth trying again later. A 4xx is our mistake: don't retry blindly. */
export class GatewayUnavailable extends Error {}

const TIMEOUT_MS = 10_000;

/**
 * The only class that talks to Razorpay over HTTP. Keys come from .env (config.razorpay) and
 * are never sent anywhere except Razorpay itself. Replaced with a fake in tests.
 */
@Injectable()
export class RazorpayGateway {
  private readonly logger = new Logger(RazorpayGateway.name);

  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  private get keys() {
    return this.config.get('razorpay', { infer: true });
  }

  /** True when both keys are present in the environment. */
  isConfigured(): boolean {
    return !!this.keys.keyId && !!this.keys.keySecret;
  }

  /** Public: Checkout needs it in the browser. */
  publicKeyId(): string {
    return this.keys.keyId;
  }

  /** "test" or "live", from the key id prefix. */
  mode(): 'test' | 'live' {
    return this.keys.keyId.startsWith('rzp_live_') ? 'live' : 'test';
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const { keyId, keySecret, apiBase } = this.keys;
    if (!keyId || !keySecret) throw new AppError('PAYMENT_KEYS_MISSING', HttpStatus.SERVICE_UNAVAILABLE);
    let res: Response;
    try {
      res = await fetch(`${apiBase}${path}`, {
        method,
        headers: {
          Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new GatewayUnavailable(err instanceof Error ? err.message : 'network error');
    }
    if (res.status >= 500) throw new GatewayUnavailable(`Razorpay ${res.status}`);
    if (!res.ok) {
      // Never log the request (it carries the auth header); Razorpay's error text is safe.
      const text = await res.text().catch(() => '');
      this.logger.warn(`Razorpay ${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
      if (res.status === 401) throw new AppError('PAYMENT_KEYS_INVALID', HttpStatus.SERVICE_UNAVAILABLE);
      throw new AppError('PAYMENT_GATEWAY_ERROR', HttpStatus.BAD_GATEWAY, { status: res.status });
    }
    return (await res.json()) as T;
  }

  createOrder(amountPaise: number, receipt: string, notes: Record<string, string>): Promise<RazorpayOrder> {
    if (!Number.isInteger(amountPaise) || amountPaise < 100) throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, { amountPaise });
    return this.call<RazorpayOrder>('POST', '/orders', { amount: amountPaise, currency: 'INR', receipt, notes });
  }

  async orderPayments(orderId: string): Promise<RazorpayPayment[]> {
    const res = await this.call<{ items: RazorpayPayment[] }>('GET', `/orders/${encodeURIComponent(orderId)}/payments`);
    return res.items ?? [];
  }

  /** Full refund of a captured payment. */
  refund(paymentId: string, amountPaise: number, notes: Record<string, string>): Promise<RazorpayRefund> {
    return this.call<RazorpayRefund>('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise, notes });
  }

  async refundsOf(paymentId: string): Promise<RazorpayRefund[]> {
    const res = await this.call<{ items: RazorpayRefund[] }>('GET', `/payments/${encodeURIComponent(paymentId)}/refunds`);
    return res.items ?? [];
  }

  /** Checkout success: signature = HMAC-SHA256(order_id + "|" + payment_id, key_secret), hex. */
  verifyPaymentSignature(orderId: string, paymentId: string, signature: string): boolean {
    if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
    return safeEqualHex(hmacSha256(this.keys.keySecret, `${orderId}|${paymentId}`), signature);
  }

  /** Webhooks: Razorpay signs the raw body with the webhook secret (HMAC-SHA256, hex). */
  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    const secret = this.keys.webhookSecret;
    if (!secret || !signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
    return safeEqualHex(hmacSha256(secret, rawBody.toString('utf8')), signature);
  }
}
