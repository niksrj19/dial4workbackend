import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../errors/app-error';
import { AuthUser } from './auth-user';
import { ROLES_KEY } from './decorators';
import { Role, STAFF_ROLES } from './role.enum';

/**
 * Global guard that runs after JwtAuthGuard. A route with @Roles(a, b) needs the caller
 * to hold at least one of them. super_admin passes every *staff* role check, but not
 * customer/worker routes (a super admin must pick those roles like anyone else).
 * Ownership ("is this MY lead?") is checked in services, not here.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const user: AuthUser | undefined = context.switchToHttp().getRequest().user;
    if (!user) throw AppError.forbidden();
    if (required.some((r) => user.roles.includes(r))) return true;
    const isStaffRoute = required.some((r) => (STAFF_ROLES as readonly Role[]).includes(r));
    if (isStaffRoute && user.roles.includes(Role.SuperAdmin)) return true;
    throw AppError.forbidden({ requiredRoles: required });
  }
}
