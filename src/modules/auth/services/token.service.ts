import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { IsNull, Repository } from 'typeorm';
import { AccessTokenPayload, RefreshTokenPayload } from '../../../common/auth/auth-user';
import { AppError } from '../../../common/errors/app-error';
import { sha256 } from '../../../common/util/crypto';
import { AppConfig } from '../../../config/configuration';
import { User } from '../../users/entities/user.entity';
import { UsersService } from '../../users/users.service';
import { RefreshToken } from '../entities/refresh-token.entity';

/** Parallel refreshes within this window are treated as one client, not as theft. */
export const REUSE_GRACE_MS = 30_000;

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: string;
}

/**
 * Two token types, two secrets:
 *  - access token: JWT signed with JWT_ACCESS_SECRET, 15 min, carries roles.
 *  - refresh token: JWT signed with JWT_REFRESH_SECRET, 90 days, carries only ids.
 * A refresh token must pass BOTH the signature check and the database check (stored as a
 * sha256 hash) — the database is what makes rotation, logout and theft detection possible.
 * Roles are re-read from the database on every refresh.
 */
@Injectable()
export class TokenService {
  private readonly refreshTtlDays: number;
  private readonly accessTtl: string;
  private readonly refreshSecret: string;

  constructor(
    private readonly jwt: JwtService,
    private readonly users: UsersService,
    @InjectRepository(RefreshToken) private readonly tokens: Repository<RefreshToken>,
    config: ConfigService<AppConfig, true>,
  ) {
    this.refreshTtlDays = config.get('auth.refreshTtlDays', { infer: true });
    this.accessTtl = config.get('auth.accessTtl', { infer: true });
    this.refreshSecret = config.get('auth.refreshSecret', { infer: true });
  }

  async issue(user: User, userAgent?: string, familyId: string = randomUUID()): Promise<TokenPair> {
    const accessPayload: AccessTokenPayload = { sub: user.id, roles: user.roles, ver: user.sessionVersion ?? 0, typ: 'access' };
    const accessToken = this.jwt.sign(accessPayload); // default secret = JWT_ACCESS_SECRET

    const refreshPayload: RefreshTokenPayload = { sub: user.id, fam: familyId, jti: randomUUID(), typ: 'refresh' };
    const refreshToken = this.jwt.sign(refreshPayload, { secret: this.refreshSecret, expiresIn: `${this.refreshTtlDays}d` });

    await this.tokens.save(
      this.tokens.create({
        userId: user.id,
        tokenHash: sha256(refreshToken),
        familyId,
        userAgent: userAgent ?? null,
        expiresAt: new Date(Date.now() + this.refreshTtlDays * 86_400_000),
      }),
    );
    return { accessToken, refreshToken, tokenType: 'Bearer', expiresIn: this.accessTtl };
  }

  /** Signature + expiry + type check. Forged or access tokens are rejected before any DB work. */
  private verifyRefreshJwt(refreshToken: string): RefreshTokenPayload {
    try {
      const payload = this.jwt.verify<RefreshTokenPayload>(refreshToken, { secret: this.refreshSecret });
      if (payload.typ !== 'refresh') throw new Error('wrong_token_type');
      return payload;
    } catch {
      throw new AppError('REFRESH_INVALID', HttpStatus.UNAUTHORIZED);
    }
  }

  async rotate(refreshToken: string, userAgent?: string): Promise<{ user: User; tokens: TokenPair }> {
    const payload = this.verifyRefreshJwt(refreshToken);
    const current = await this.tokens.findOne({ where: { tokenHash: sha256(refreshToken) } });
    if (!current || current.userId !== payload.sub) throw new AppError('REFRESH_INVALID', HttpStatus.UNAUTHORIZED);

    if (current.revokedAt) {
      // Several requests refreshing at the same moment (a web app prefetching pages) all send
      // the same token. Within a short grace window that is normal — give them a pair too.
      const justRotated = !!current.replacedBy && Date.now() - current.revokedAt.getTime() < REUSE_GRACE_MS;
      if (!justRotated) {
        // A rotated-out token came back later: assume it was stolen and end every session from that login.
        await this.tokens.update({ familyId: current.familyId, revokedAt: IsNull() }, { revokedAt: new Date() });
        throw new AppError('REFRESH_INVALID', HttpStatus.UNAUTHORIZED);
      }
      const familyAlive = await this.tokens.exist({ where: { familyId: current.familyId, revokedAt: IsNull() } });
      if (!familyAlive) throw new AppError('REFRESH_INVALID', HttpStatus.UNAUTHORIZED);
    }
    if (current.expiresAt.getTime() < Date.now()) throw new AppError('REFRESH_INVALID', HttpStatus.UNAUTHORIZED);

    const user = await this.users.findById(current.userId);
    if (!user) throw new AppError('REFRESH_INVALID', HttpStatus.UNAUTHORIZED);
    if (user.status !== 'active') throw new AppError('ACCOUNT_SUSPENDED', HttpStatus.FORBIDDEN);

    const tokens = await this.issue(user, userAgent, current.familyId);
    if (!current.revokedAt) {
      const next = await this.tokens.findOneOrFail({ where: { tokenHash: sha256(tokens.refreshToken) } });
      await this.tokens.update({ id: current.id }, { revokedAt: new Date(), replacedBy: next.id });
    }
    return { user, tokens };
  }

  /** Logout. Silently ignores garbage so the endpoint can't be used to probe tokens. */
  async revoke(refreshToken: string): Promise<void> {
    await this.tokens.update({ tokenHash: sha256(refreshToken), revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  /**
   * Logs a user out everywhere, straight away (admin suspends the account or changes roles):
   * refresh tokens are revoked, and raising the session version makes every access token
   * already handed out fail on its next API call.
   */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.tokens.update({ userId, revokedAt: IsNull() }, { revokedAt: new Date() });
    await this.users.endAllSessions(userId);
  }
}
