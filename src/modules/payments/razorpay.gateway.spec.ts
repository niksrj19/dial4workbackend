import { createHmac } from 'crypto';
import { RazorpayGateway } from './razorpay.gateway';

describe('RazorpayGateway.verifyWebhookSignature', () => {
  const gateway = new RazorpayGateway();
  const secret = 'whsec_test_123456';
  const body = Buffer.from(JSON.stringify({ event: 'payment.captured' }));
  const sign = (b: Buffer, s = secret) => createHmac('sha256', s).update(b.toString('utf8')).digest('hex');

  it('accepts a correct signature', () => {
    expect(gateway.verifyWebhookSignature(body, sign(body), secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(gateway.verifyWebhookSignature(body, sign(body, 'other-secret'), secret)).toBe(false);
  });

  it('rejects a modified body', () => {
    expect(gateway.verifyWebhookSignature(Buffer.from('{"event":"x"}'), sign(body), secret)).toBe(false);
  });

  it('rejects empty or non-hex signatures', () => {
    expect(gateway.verifyWebhookSignature(body, '', secret)).toBe(false);
    expect(gateway.verifyWebhookSignature(body, 'not-hex!', secret)).toBe(false);
  });
});
