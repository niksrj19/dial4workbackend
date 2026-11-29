import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Role } from '../../common/auth/role.enum';
import { AppError } from '../../common/errors/app-error';
import { normalizeIndianPhone } from '../../common/util/phone';
import { AppConfig } from '../../config/configuration';
import { AnalyticsService } from '../analytics/analytics.service';
import { User } from '../users/entities/user.entity';
import { MeView } from '../users/dto/users.dto';
import { UsersService } from '../users/users.service';
import { AuthIdentity } from './entities/auth-identity.entity';
import { GoogleVerifier } from './services/google-verifier.service';
import { OtpService } from './services/otp.service';
import { TokenPair, TokenService } from './services/token.service';
import { TurnstileService } from './services/turnstile.service';

export interface RequestContext {
  ip?: string;
  userAgent?: string;
  deviceId?: string;
}

export interface LoginResult {
  user: ReturnType<UsersService['toMe']>;
  tokens: TokenPair;
  isNewUser: boolean;
}

/** Orchestrates login flows. Each step (OTP, tokens, Google) lives in its own small service. */
@Injectable()
export class AuthService {
  private readonly superAdminPhones: Set<string>;
  private readonly superAdminEmails: Set<string>;
  private readonly phoneLoginEnabled: boolean;

  constructor(
    private readonly otp: OtpService,
    private readonly tokens: TokenService,
    private readonly google: GoogleVerifier,
    private readonly turnstile: TurnstileService,
    private readonly users: UsersService,
    private readonly analytics: AnalyticsService,
    @InjectRepository(AuthIdentity) private readonly identities: Repository<AuthIdentity>,
    @InjectDataSource() private readonly db: DataSource,
    config: ConfigService<AppConfig, true>,
  ) {
    this.superAdminPhones = new Set(
      config
        .get('auth.superAdminPhones', { infer: true })
        .map((p) => normalizeIndianPhone(p))
        .filter((p): p is string => !!p),
    );
    this.superAdminEmails = new Set(config.get('auth.superAdminEmails', { infer: true }));
    this.phoneLoginEnabled = config.get('auth.phoneLoginEnabled', { infer: true });
  }

  private phoneOrThrow(raw: string): string {
    const phone = normalizeIndianPhone(raw);
    if (!phone) throw new AppError('INVALID_PHONE', HttpStatus.BAD_REQUEST);
    return phone;
  }

  /** The WhatsApp "verify your number" flow is off unless PHONE_VERIFICATION_ENABLED=true. */
  private assertPhoneVerification() {
    if (!this.users.phoneVerificationEnabled) throw new AppError('PHONE_VERIFICATION_OFF', HttpStatus.NOT_FOUND);
  }

  /** Phone OTP login is off unless PHONE_LOGIN_ENABLED=true (dev/testing only; refused in production). */
  private assertPhoneLogin() {
    if (!this.phoneLoginEnabled) throw new AppError('PHONE_LOGIN_DISABLED', HttpStatus.FORBIDDEN);
  }

  async sendLoginOtp(rawPhone: string, turnstileToken: string | undefined, ctx: RequestContext) {
    this.assertPhoneLogin();
    const phone = this.phoneOrThrow(rawPhone);
    if (!(await this.turnstile.verify(turnstileToken, ctx.ip))) {
      throw new AppError('BOT_CHECK_FAILED', HttpStatus.FORBIDDEN);
    }
    return this.otp.send(phone, 'login', ctx.ip);
  }

  async verifyLoginOtp(rawPhone: string, code: string, ctx: RequestContext): Promise<LoginResult> {
    this.assertPhoneLogin();
    const phone = this.phoneOrThrow(rawPhone);
    await this.otp.verify(phone, 'login', code);

    let isNewUser = false;
    let user = await this.users.findByPhone(phone);
    if (!user) {
      user = await this.users.createWithPhone(phone);
      isNewUser = true;
    }
    await this.upsertIdentity(user.id, 'phone', phone);
    return this.finishLogin(user, isNewUser, ctx, 'phone');
  }

  async loginWithGoogle(idToken: string, ctx: RequestContext): Promise<LoginResult> {
    const profile = await this.google.verify(idToken);
    let isNewUser = false;

    const identity = await this.identities.findOne({ where: { provider: 'google', providerUid: profile.sub } });
    let user = identity ? await this.users.findById(identity.userId) : null;
    if (!user) user = await this.users.findByEmail(profile.email);
    if (!user) {
      user = await this.users.createWithEmail(profile.email, profile.name, profile.picture);
      isNewUser = true;
    }
    await this.upsertIdentity(user.id, 'google', profile.sub);
    user = await this.users.useGoogleEmail(user, profile.email);
    return this.finishLogin(user, isNewUser, ctx, 'google');
  }

  /**
   * A signed-in (Google) user proves a phone number by WhatsApp OTP — once, until they change it.
   * Capped per account per day so nobody can use us to send OTPs in bulk.
   */
  async sendLinkPhoneOtp(userId: string, rawPhone: string, ctx: RequestContext) {
    this.assertPhoneVerification();
    const phone = this.phoneOrThrow(rawPhone);
    const me = await this.users.getById(userId);
    if (me.phone === phone && me.phoneVerifiedAt) throw new AppError('PHONE_ALREADY_VERIFIED', HttpStatus.CONFLICT);
    const owner = await this.users.findByPhone(phone);
    if (owner && owner.id !== userId && owner.phoneVerifiedAt && !(await this.canMergeInto(userId, owner))) {
      throw new AppError('PHONE_TAKEN', HttpStatus.CONFLICT);
    }
    return this.otp.send(phone, 'link', ctx.ip, userId);
  }

  /**
   * Checks the code and attaches the phone. If the number already belongs to an older account
   * (e.g. created with phone login before) and this Google account is brand new, the Google
   * sign-in is moved onto that older account — the person keeps their history — and new tokens
   * for it are returned (merged = true).
   */
  async verifyLinkPhoneOtp(userId: string, rawPhone: string, code: string, ctx?: RequestContext): Promise<{ user: MeView; merged: boolean; tokens?: TokenPair }> {
    this.assertPhoneVerification();
    const phone = this.phoneOrThrow(rawPhone);
    await this.otp.verify(phone, 'link', code, userId);
    const owner = await this.users.findByPhone(phone);

    // Another account only typed this number in (verification was off then): the prover gets it.
    if (owner && owner.id !== userId && owner.phoneVerifiedAt) {
      if (!(await this.canMergeInto(userId, owner))) throw new AppError('PHONE_TAKEN', HttpStatus.CONFLICT);
      const merged = await this.mergeInto(userId, owner);
      if (merged.status !== 'active') throw new AppError('ACCOUNT_SUSPENDED', HttpStatus.FORBIDDEN);
      const tokens = await this.tokens.issue(merged, ctx?.userAgent);
      await this.analytics.track({ eventName: 'login', userId: merged.id, props: { method: 'google', mergedFrom: userId } });
      return { user: this.users.toMe(merged), merged: true, tokens };
    }
    const user = await this.users.attachVerifiedPhone(userId, phone);
    await this.upsertIdentity(user.id, 'phone', phone);
    return { user: this.users.toMe(user), merged: false };
  }

  /** Only a brand-new account (no contacts, reviews, worker profile, staff role) is folded into an older one. */
  private async canMergeInto(userId: string, owner: User): Promise<boolean> {
    const [row] = await this.db.query(
      `SELECT
         EXISTS (SELECT 1 FROM contact_leads WHERE customer_id = $1 OR worker_id = $1)
      OR EXISTS (SELECT 1 FROM reviews WHERE customer_id = $1)
      OR EXISTS (SELECT 1 FROM review_reports WHERE reported_by = $1)
      OR EXISTS (SELECT 1 FROM worker_profiles WHERE user_id = $1)
      OR EXISTS (SELECT 1 FROM users WHERE id = $1 AND roles && ARRAY['ops_admin','analyst','super_admin'])
      OR EXISTS (SELECT 1 FROM auth_identities WHERE user_id = $2 AND provider = 'google') AS busy`,
      [userId, owner.id],
    );
    return !row.busy;
  }

  private async mergeInto(userId: string, owner: User): Promise<User> {
    await this.db.transaction(async (em) => {
      const [me] = await em.query(`SELECT email, name, photo_url, roles FROM users WHERE id = $1 FOR UPDATE`, [userId]);
      await em.query(`UPDATE users SET email = NULL WHERE id = $1`, [userId]); // free the unique email first
      await em.query(
        `UPDATE users SET email = COALESCE(email, $2), name = COALESCE(name, $3), photo_url = COALESCE(photo_url, $4),
                roles = ARRAY(SELECT DISTINCT unnest(roles || $5::text[])), updated_at = now()
         WHERE id = $1`,
        [owner.id, me.email, me.name, me.photo_url, me.roles],
      );
      await em.query(`UPDATE auth_identities SET user_id = $2 WHERE user_id = $1 AND provider = 'google'`, [userId, owner.id]);
      await em.query(
        `UPDATE referrals SET referred_user_id = $2 WHERE referred_user_id = $1 AND NOT EXISTS (SELECT 1 FROM referrals WHERE referred_user_id = $2)`,
        [userId, owner.id],
      );
      await em.query(`DELETE FROM users WHERE id = $1`, [userId]); // tokens, devices, consents, OTPs cascade
    });
    return this.users.getById(owner.id);
  }

  async refresh(refreshToken: string, ctx: RequestContext) {
    const { user, tokens } = await this.tokens.rotate(refreshToken, ctx.userAgent);
    return { user: this.users.toMe(user), tokens };
  }

  logout(refreshToken: string) {
    return this.tokens.revoke(refreshToken);
  }

  private async finishLogin(user: User, isNewUser: boolean, ctx: RequestContext, method: string): Promise<LoginResult> {
    const byPhone = !!user.phone && this.superAdminPhones.has(user.phone);
    const byEmail = method === 'google' && !!user.email && this.superAdminEmails.has(user.email.toLowerCase());
    if (byPhone || byEmail) {
      user = await this.users.ensureRole(user, Role.SuperAdmin);
    }
    if (user.status !== 'active') throw new AppError('ACCOUNT_SUSPENDED', HttpStatus.FORBIDDEN);

    await this.users.recordDevice(user.id, ctx.deviceId, ctx.userAgent, ctx.ip);
    const tokens = await this.tokens.issue(user, ctx.userAgent);
    await this.analytics.track({
      eventName: isNewUser ? 'signup' : 'login',
      userId: user.id,
      props: { method },
    });
    return { user: this.users.toMe(user), tokens, isNewUser };
  }

  private async upsertIdentity(userId: string, provider: 'phone' | 'google', providerUid: string) {
    await this.identities
      .createQueryBuilder()
      .insert()
      .values({ userId, provider, providerUid })
      .orIgnore()
      .execute();
  }
}
