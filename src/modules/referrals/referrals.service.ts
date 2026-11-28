import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { randomInt } from 'crypto';
import { DataSource, IsNull, Repository } from 'typeorm';
import { Role } from '../../common/auth/role.enum';
import { DomainEvents } from '../../common/events/domain-events';
import { AppError } from '../../common/errors/app-error';
import { AppConfig } from '../../config/configuration';
import { AnalyticsService } from '../analytics/analytics.service';
import { AuditService } from '../audit/audit.service';
import { UsersService } from '../users/users.service';
import { ApplyReferralDto, CreateReferralCodeDto } from './dto/referrals.dto';
import { AcquisitionChannel, Referral, ReferralCode, ReferralCodeType } from './entities/referral.entities';

/** Codes are typed by people with low literacy: no 0/O or 1/I/L confusion. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const APPLY_WINDOW_MS = 7 * 86_400_000;

const DEFAULT_CHANNEL: Record<ReferralCodeType, AcquisitionChannel> = {
  worker: 'friend',
  agent: 'field_agent',
  campaign: 'other',
};

const normalizeCode = (code: string) => code.trim().toUpperCase();

/** Builds "RAMESH7K2" from a name, falling back to "KAAM" for names without Latin letters. */
export function buildWorkerCode(name: string | null, random: () => number = () => randomInt(0, ALPHABET.length)): string {
  const prefix = (name ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6) || 'KAAM';
  const suffix = Array.from({ length: 3 }, () => ALPHABET[random()]).join('');
  return `${prefix}${suffix}`;
}

@Injectable()
export class ReferralsService {
  private readonly publicUrl: string;

  constructor(
    @InjectRepository(ReferralCode) private readonly codes: Repository<ReferralCode>,
    @InjectRepository(Referral) private readonly referrals: Repository<Referral>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly users: UsersService,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditService,
    config: ConfigService<AppConfig, true>,
  ) {
    this.publicUrl = config.get('publicAppUrl', { infer: true });
  }

  /** A worker's personal code, created the first time they open the "invite" screen. */
  async getOrCreateWorkerCode(userId: string): Promise<ReferralCode> {
    const existing = await this.codes.findOne({ where: { ownerUserId: userId, type: 'worker' } });
    if (existing) return existing;
    const user = await this.users.getById(userId);
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = buildWorkerCode(user.name);
      const inserted = await this.codes
        .createQueryBuilder()
        .insert()
        .values({ code, type: 'worker', ownerUserId: userId, channel: 'friend' })
        .orIgnore()
        .returning('*')
        .execute();
      if (inserted.raw.length) return this.codes.findOneOrFail({ where: { code } });
      // Either the code was taken, or a parallel request created this worker's code — re-check.
      const mine = await this.codes.findOne({ where: { ownerUserId: userId, type: 'worker' } });
      if (mine) return mine;
    }
    throw new AppError('INTERNAL', HttpStatus.INTERNAL_SERVER_ERROR);
  }

  async myReferral(userId: string) {
    const code = await this.getOrCreateWorkerCode(userId);
    const [stats] = await this.db.query(
      `SELECT count(*)::int AS joined, count(qualified_at)::int AS listed FROM referrals WHERE code_id = $1`,
      [code.id],
    );
    const shareUrl = `${this.publicUrl}/join?ref=${code.code}`;
    return {
      code: code.code,
      shareUrl,
      shareText: {
        hi: `मैं इस ऐप से काम पाता हूँ। आप भी जुड़ें — मेरा कोड ${code.code} डालें: ${shareUrl}`,
        en: `I get work through this app. Join too — use my code ${code.code}: ${shareUrl}`,
      },
      joined: stats.joined,
      listed: stats.listed,
    };
  }

  /** Records how this person came to us. Once only, within 7 days of sign-up and before listing. */
  async apply(userId: string, dto: ApplyReferralDto) {
    if (await this.referrals.exist({ where: { referredUserId: userId } })) throw new AppError('ALREADY_REFERRED', HttpStatus.CONFLICT);
    const user = await this.users.getById(userId);
    if (Date.now() - user.createdAt.getTime() > APPLY_WINDOW_MS) throw new AppError('REFERRAL_WINDOW_CLOSED', HttpStatus.BAD_REQUEST);

    let code: ReferralCode | null = null;
    if (dto.code) {
      code = await this.codes.findOne({ where: { code: normalizeCode(dto.code), isActive: true } });
      if (!code) throw new AppError('REFERRAL_CODE_INVALID', HttpStatus.BAD_REQUEST);
      if (code.ownerUserId === userId) throw new AppError('CANNOT_REFER_SELF', HttpStatus.BAD_REQUEST);
    }
    const channel = code ? (code.channel ?? DEFAULT_CHANNEL[code.type]) : dto.channel!;

    let referral: Referral;
    try {
      referral = await this.referrals.save(
        this.referrals.create({
          referredUserId: userId,
          codeId: code?.id ?? null,
          referrerUserId: code?.ownerUserId ?? null,
          channel,
          selfReported: !code,
        }),
      );
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new AppError('ALREADY_REFERRED', HttpStatus.CONFLICT);
      throw err;
    }
    await this.analytics.track({
      eventName: 'referral_applied',
      userId,
      role: user.roles.includes(Role.Worker) ? Role.Worker : (user.roles[0] ?? null),
      props: { channel, codeType: code?.type ?? null, code: code?.code ?? null, selfReported: !code },
    });
    return { channel, code: code?.code ?? null, selfReported: !code, createdAt: referral.createdAt };
  }

  /** A referred worker finished onboarding: this is what "a successful referral" means. */
  @OnEvent(DomainEvents.WorkerListed, { async: true, promisify: true })
  async onWorkerListed(e: { workerId: string }) {
    await this.referrals.update({ referredUserId: e.workerId, qualifiedAt: IsNull() }, { qualifiedAt: new Date() });
  }

  // ---- admin

  async createCode(dto: CreateReferralCodeDto, adminId: string) {
    const code = normalizeCode(dto.code);
    if (await this.codes.exist({ where: { code } })) throw new AppError('CODE_TAKEN', HttpStatus.CONFLICT);
    const saved = await this.codes.save(
      this.codes.create({ code, type: dto.type, channel: dto.channel, label: dto.label ?? null, createdBy: adminId }),
    );
    await this.audit.record({ adminId, action: 'referral_code.create', targetType: 'referral_code', targetId: saved.id, meta: { code, type: dto.type } });
    return saved;
  }

  async setCodeActive(codeId: string, isActive: boolean, adminId: string) {
    const code = await this.codes.findOne({ where: { id: codeId } });
    if (!code) throw AppError.notFound({ entity: 'referral_code' });
    code.isActive = isActive;
    await this.audit.record({ adminId, action: isActive ? 'referral_code.activate' : 'referral_code.deactivate', targetType: 'referral_code', targetId: codeId });
    return this.codes.save(code);
  }

  /** Every campaign/agent code with its numbers. Worker codes are in the top-referrers list. */
  /** One page of codes, most signups first. Without a type: campaign and agent codes (not every worker's). */
  async listCodes(opts: { type?: ReferralCodeType; limit: number; offset: number }) {
    const where = `($1::text IS NULL AND c.type <> 'worker') OR c.type = $1`;
    const [items, [{ total }]] = await Promise.all([
      this.db.query(
        `SELECT c.id, c.code, c.type, c.channel, c.label, c.is_active AS "isActive", c.created_at AS "createdAt",
                count(r.id)::int AS signups, count(r.qualified_at)::int AS "listedWorkers"
         FROM referral_codes c LEFT JOIN referrals r ON r.code_id = c.id
         WHERE ${where}
         GROUP BY c.id ORDER BY signups DESC, c.created_at DESC, c.id
         LIMIT $2 OFFSET $3`,
        [opts.type ?? null, opts.limit, opts.offset],
      ),
      this.db.query(`SELECT count(*)::int AS total FROM referral_codes c WHERE ${where}`, [opts.type ?? null]),
    ]);
    return { items, total, limit: opts.limit, offset: opts.offset };
  }

  /**
   * Acquisition report: how people found us, and how many became listed workers.
   * Grouped by channel and by code type, plus the top referring workers.
   */
  async report(from: string, to: string) {
    const range = `r.created_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
                   AND r.created_at < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'`;
    const byChannel = await this.db.query(
      `SELECT r.channel, count(*)::int AS signups, count(r.qualified_at)::int AS "listedWorkers",
              count(*) FILTER (WHERE r.self_reported)::int AS "selfReported"
       FROM referrals r WHERE ${range} GROUP BY r.channel ORDER BY signups DESC`,
      [from, to],
    );
    const byCodeType = await this.db.query(
      `SELECT COALESCE(c.type, 'no_code') AS "codeType", count(*)::int AS signups, count(r.qualified_at)::int AS "listedWorkers"
       FROM referrals r LEFT JOIN referral_codes c ON c.id = r.code_id
       WHERE ${range} GROUP BY 1 ORDER BY signups DESC`,
      [from, to],
    );
    const topReferrers = await this.db.query(
      `SELECT r.referrer_user_id AS "workerId", u.name, c.code,
              count(*)::int AS signups, count(r.qualified_at)::int AS "listedWorkers"
       FROM referrals r JOIN users u ON u.id = r.referrer_user_id JOIN referral_codes c ON c.id = r.code_id
       WHERE ${range} AND r.referrer_user_id IS NOT NULL
       GROUP BY r.referrer_user_id, u.name, c.code ORDER BY "listedWorkers" DESC, signups DESC LIMIT 50`,
      [from, to],
    );
    const [noAttribution] = await this.db.query(
      `SELECT count(*)::int AS count FROM users u
       WHERE 'worker' = ANY(u.roles) AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.referred_user_id = u.id)
         AND u.created_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
         AND u.created_at < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'`,
      [from, to],
    );
    return { from, to, byChannel, byCodeType, topReferrers, workersWithoutAttribution: noAttribution.count };
  }
}
