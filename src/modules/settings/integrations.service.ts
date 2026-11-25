import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppConfig } from '../../config/configuration';
import { AuditService } from '../audit/audit.service';
import { IntegrationSecret } from './entities/integration-secret.entity';
import { SecretsCipher } from './secrets-cipher';

export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

const RAZORPAY_FIELDS = { keyId: 'key_id', keySecret: 'key_secret', webhookSecret: 'webhook_secret' } as const;

/** Stores and reads third-party credentials. Decrypted values never leave the backend. */
@Injectable()
export class IntegrationsService {
  private readonly cipher: SecretsCipher;

  constructor(
    @InjectRepository(IntegrationSecret) private readonly secrets: Repository<IntegrationSecret>,
    private readonly audit: AuditService,
    config: ConfigService<AppConfig, true>,
  ) {
    this.cipher = new SecretsCipher(config.get('secretsMasterKey', { infer: true }));
  }

  async setRazorpay(mode: 'test' | 'live', creds: RazorpayCredentials, adminId: string, ip?: string) {
    for (const [field, name] of Object.entries(RAZORPAY_FIELDS)) {
      const plain = creds[field as keyof RazorpayCredentials];
      const enc = this.cipher.encrypt(plain);
      await this.secrets.upsert(
        { provider: 'razorpay', mode, name, ...enc, last4: plain.slice(-4), updatedBy: adminId },
        ['provider', 'mode', 'name'],
      );
    }
    await this.audit.record({ adminId, action: 'integration.razorpay.keys_set', targetType: 'integration', targetId: `razorpay:${mode}`, ip });
    return this.maskedRazorpay();
  }

  /** What the admin screen shows: which keys exist and their last 4 characters only. */
  async maskedRazorpay() {
    const rows = await this.secrets.find({ where: { provider: 'razorpay' } });
    const out: Record<string, Record<string, { last4: string; updatedAt: Date }>> = { test: {}, live: {} };
    for (const r of rows) out[r.mode][r.name] = { last4: r.last4, updatedAt: r.updatedAt };
    return {
      test: { configured: Object.keys(out.test).length === 3, keys: out.test },
      live: { configured: Object.keys(out.live).length === 3, keys: out.live },
    };
  }

  async getRazorpay(mode: 'test' | 'live'): Promise<RazorpayCredentials | null> {
    const rows = await this.secrets.find({ where: { provider: 'razorpay', mode } });
    if (rows.length < 3) return null;
    const byName = Object.fromEntries(rows.map((r) => [r.name, this.cipher.decrypt(r)]));
    return { keyId: byName.key_id, keySecret: byName.key_secret, webhookSecret: byName.webhook_secret };
  }

  /** Calls Razorpay with the stored keys to prove they work before payments are switched on. */
  async testRazorpay(mode: 'test' | 'live'): Promise<{ ok: boolean; status?: number }> {
    const creds = await this.getRazorpay(mode);
    if (!creds) return { ok: false };
    try {
      const res = await fetch('https://api.razorpay.com/v1/orders?count=1', {
        headers: { Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}` },
      });
      return { ok: res.ok, status: res.status };
    } catch {
      return { ok: false };
    }
  }
}
