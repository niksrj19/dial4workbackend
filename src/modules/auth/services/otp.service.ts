import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, MoreThan, Repository } from 'typeorm';
import { AppError } from '../../../common/errors/app-error';
import { hmacSha256, randomOtp, safeEqualHex } from '../../../common/util/crypto';
import { AppConfig } from '../../../config/configuration';
import { OTP_CHANNEL, OtpChannel } from '../channels/otp-channel';
import { OtpRequest } from '../entities/otp-request.entity';

export const OTP_RULES = {
  ttlSeconds: 5 * 60,
  resendCooldownSeconds: 30,
  maxPerHour: 5,
  maxAttempts: 5,
  /** Phone-verification OTPs one signed-in account may request in 24h (anti-abuse, protects the WhatsApp bill). */
  maxPerUserPerDay: 5,
} as const;

export interface OtpSendResult {
  expiresInSec: number;
  resendInSec: number;
  channel: 'console' | 'whatsapp';
  devCode?: string;
}

/**
 * Issues and checks one-time codes. Abuse limits live here (cooldown, hourly cap,
 * attempt cap) so they hold no matter which controller calls it.
 */
@Injectable()
export class OtpService {
  private readonly pepper: string;

  constructor(
    @InjectRepository(OtpRequest) private readonly otps: Repository<OtpRequest>,
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(OTP_CHANNEL) private readonly channel: OtpChannel,
    config: ConfigService<AppConfig, true>,
  ) {
    this.pepper = config.get('auth.otpPepper', { infer: true });
  }

  private hash(phone: string, purpose: string, code: string) {
    return hmacSha256(this.pepper, `${phone}:${purpose}:${code}`);
  }

  async send(phone: string, purpose: 'login' | 'link', ip?: string, userId?: string): Promise<OtpSendResult> {
    const now = Date.now();
    if (userId) {
      const today = await this.otps.count({ where: { userId, createdAt: MoreThan(new Date(now - 86_400_000)) } });
      if (today >= OTP_RULES.maxPerUserPerDay) throw new AppError('PHONE_VERIFY_LIMIT', HttpStatus.TOO_MANY_REQUESTS);
    }
    const latest = await this.otps.findOne({ where: { phone }, order: { createdAt: 'DESC' } });
    if (latest && now - latest.createdAt.getTime() < OTP_RULES.resendCooldownSeconds * 1000) {
      throw new AppError('OTP_COOLDOWN', HttpStatus.TOO_MANY_REQUESTS);
    }
    const lastHour = await this.otps.count({ where: { phone, createdAt: MoreThan(new Date(now - 3600_000)) } });
    if (lastHour >= OTP_RULES.maxPerHour) throw new AppError('OTP_LIMIT', HttpStatus.TOO_MANY_REQUESTS);

    // Only the newest code is valid.
    await this.otps.update({ phone, purpose, consumedAt: IsNull() }, { consumedAt: new Date() });

    const code = randomOtp();
    await this.otps.save(
      this.otps.create({
        phone,
        purpose,
        ip: ip ?? null,
        userId: userId ?? null,
        codeHash: this.hash(phone, purpose, code),
        expiresAt: new Date(now + OTP_RULES.ttlSeconds * 1000),
      }),
    );

    let delivery: { devCode?: string };
    try {
      delivery = await this.channel.send(phone, code);
    } catch {
      throw new AppError('OTP_DELIVERY_FAILED', HttpStatus.BAD_GATEWAY);
    }
    return {
      expiresInSec: OTP_RULES.ttlSeconds,
      resendInSec: OTP_RULES.resendCooldownSeconds,
      channel: this.channel.name,
      ...(delivery.devCode ? { devCode: delivery.devCode } : {}),
    };
  }

  /** Throws OTP_INVALID unless the newest live code for this phone matches. Single use. */
  async verify(phone: string, purpose: 'login' | 'link', code: string, userId?: string): Promise<void> {
    const ok = await this.dataSource.transaction(async (em) => {
      const otp = await em.getRepository(OtpRequest).findOne({
        // A linking code only works for the account that asked for it.
        where: { phone, purpose, consumedAt: IsNull(), expiresAt: MoreThan(new Date()), ...(userId ? { userId } : {}) },
        order: { createdAt: 'DESC' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!otp || otp.attempts >= OTP_RULES.maxAttempts) return false;

      if (!safeEqualHex(otp.codeHash, this.hash(phone, purpose, code))) {
        otp.attempts += 1;
        await em.save(otp);
        return false;
      }
      otp.consumedAt = new Date();
      await em.save(otp);
      return true;
    });
    if (!ok) throw new AppError('OTP_INVALID', HttpStatus.UNAUTHORIZED);
  }
}
