import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { Request } from 'express';
import { DataSource } from 'typeorm';
import { CacheService } from '../cache/cache.service';
import { AppError } from '../errors/app-error';
import { AccessTokenPayload, AuthUser } from './auth-user';
import { IS_PUBLIC_KEY, OPTIONAL_AUTH_KEY } from './decorators';

/** How long an account's status, roles and session version are remembered. Changes clear it at once on this server. */
const ACTIVE_TTL_MS = 30_000;
export const activeUserKey = (userId: string) => `auth:active:${userId}`;

/**
 * Global guard: every route needs a valid Bearer access token unless marked @Public().
 * @OptionalAuth() routes accept anonymous calls but still read the token when present.
 *
 * Each call: the token's signature is checked with the access-token secret, then the account must
 * still exist and be active — so a disabled or deleted user is locked out straight away, not when
 * their token expires. Roles also come from the database, not the token, and a token issued before
 * the person was signed out everywhere (suspend, admin role change) is refused with SESSION_ENDED.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    @InjectDataSource() private readonly db: DataSource,
    private readonly cache: CacheService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets);
    const isOptional = this.reflector.getAllAndOverride<boolean>(OPTIONAL_AUTH_KEY, targets);
    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const token = this.extractToken(req);

    if (isPublic && !isOptional) return true;
    if (!token) {
      if (isPublic || isOptional) return true;
      throw new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED);
    }

    let payload: AccessTokenPayload;
    try {
      payload = this.jwt.verify<AccessTokenPayload>(token);
      // Defence in depth: only access tokens are accepted here (refresh tokens use another secret anyway).
      if (payload.typ !== 'access') throw new Error('wrong_token_type');
    } catch {
      if (isOptional) return true;
      throw new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED);
    }
    const account = await this.account(payload.sub);
    if (!account || (payload.ver ?? 0) !== account.ver) {
      if (isOptional) return true;
      throw new AppError('SESSION_ENDED', HttpStatus.UNAUTHORIZED);
    }
    req.user = { id: payload.sub, roles: account.roles };
    return true;
  }

  /** The account's current roles, or null if it no longer exists or is not active. */
  private account(userId: string): Promise<{ roles: AuthUser['roles']; ver: number } | null> {
    return this.cache.wrap(activeUserKey(userId), ACTIVE_TTL_MS, async () => {
      const [row] = await this.db.query(`SELECT status, roles, session_version FROM users WHERE id = $1`, [userId]);
      return row?.status === 'active' ? { roles: row.roles ?? [], ver: Number(row.session_version) } : null;
    });
  }

  private extractToken(req: Request): string | undefined {
    const [type, token] = (req.headers.authorization ?? '').split(' ');
    return type === 'Bearer' && token ? token : undefined;
  }
}
