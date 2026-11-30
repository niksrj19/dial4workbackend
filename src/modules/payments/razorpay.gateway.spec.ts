import { createHmac } from 'crypto';
import { RazorpayGateway } from './razorpay.gateway';

const keys = { keyId: 'rzp_test_abc123', keySecret: 'key_secret_123456', webhookSecret: 'whsec_test_123456', apiBase: 'http://localhost' };
const gateway = new RazorpayGateway({ get: () => keys } as never);
const hmac = (value: string, secret: string) => createHmac('sha256', secret).update(value).digest('hex');

describe('RazorpayGateway.verifyPaymentSignature (Checkout success)', () => {
  const sig = hmac('order_1|pay_1', keys.keySecret);

  it('accepts HMAC-SHA256(order_id|payment_id, key_secret)', () => {
    expect(gateway.verifyPaymentSignature('order_1', 'pay_1', sig)).toBe(true);
  });

  it('rejects the signature of another payment or order', () => {
    expect(gateway.verifyPaymentSignature('order_1', 'pay_2', sig)).toBe(false);
    expect(gateway.verifyPaymentSignature('order_2', 'pay_1', sig)).toBe(false);
  });

  it('rejects a signature made with another secret, or junk', () => {
    expect(gateway.verifyPaymentSignature('order_1', 'pay_1', hmac('order_1|pay_1', 'wrong-secret'))).toBe(false);
    expect(gateway.verifyPaymentSignature('order_1', 'pay_1', '')).toBe(false);
    expect(gateway.verifyPaymentSignature('order_1', 'pay_1', 'zz')).toBe(false);
  });
});

describe('RazorpayGateway.verifyWebhookSignature', () => {
  const body = Buffer.from(JSON.stringify({ event: 'payment.captured' }));
  const sign = (b: Buffer, s = keys.webhookSecret) => hmac(b.toString('utf8'), s);

  it('accepts a correct signature', () => {
    expect(gateway.verifyWebhookSignature(body, sign(body))).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(gateway.verifyWebhookSignature(body, sign(body, 'other-secret'))).toBe(false);
  });

  it('rejects a modified body', () => {
    expect(gateway.verifyWebhookSignature(Buffer.from('{"event":"x"}'), sign(body))).toBe(false);
  });

  it('rejects empty or non-hex signatures', () => {
    expect(gateway.verifyWebhookSignature(body, '')).toBe(false);
    expect(gateway.verifyWebhookSignature(body, 'not-hex!')).toBe(false);
  });

  it('refuses every webhook when no webhook secret is configured', () => {
    const noSecret = new RazorpayGateway({ get: () => ({ ...keys, webhookSecret: '' }) } as never);
    expect(noSecret.verifyWebhookSignature(body, sign(body))).toBe(false);
  });
});

describe('RazorpayGateway mode', () => {
  it('reads test/live from the key id', () => {
    expect(gateway.mode()).toBe('test');
    expect(new RazorpayGateway({ get: () => ({ ...keys, keyId: 'rzp_live_x1' }) } as never).mode()).toBe('live');
  });
});
