import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { AppError } from '../errors/app-error';
import { AccessTokenPayload, AuthUser } from './auth-user';
import { IS_PUBLIC_KEY, OPTIONAL_AUTH_KEY } from './decorators';

/**
 * Global guard: every route needs a valid Bearer access token unless marked @Public().
 * @OptionalAuth() routes accept anonymous calls but still read the token when present.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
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

    try {
      const payload = this.jwt.verify<AccessTokenPayload>(token);
      // Defence in depth: only access tokens are accepted here (refresh tokens use another secret anyway).
      if (payload.typ !== 'access') throw new Error('wrong_token_type');
      req.user = { id: payload.sub, roles: payload.roles ?? [] };
      return true;
    } catch {
      if (isOptional) return true;
      throw new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED);
    }
  }

  private extractToken(req: Request): string | undefined {
    const [type, token] = (req.headers.authorization ?? '').split(' ');
    return type === 'Bearer' && token ? token : undefined;
  }
}
