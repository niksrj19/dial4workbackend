import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../errors/app-error';
import { RolesGuard } from './roles.guard';
import { Role } from './role.enum';

function contextWith(roles: Role[] | undefined, required: Role[] | undefined): { ctx: ExecutionContext; reflector: Reflector } {
  const reflector = new Reflector();
  jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(required);
  const ctx = {
    getHandler: () => null,
    getClass: () => null,
    switchToHttp: () => ({ getRequest: () => ({ user: roles ? { id: 'u1', roles } : undefined }) }),
  } as unknown as ExecutionContext;
  return { ctx, reflector };
}

describe('RolesGuard', () => {
  it('allows routes without @Roles', () => {
    const { ctx, reflector } = contextWith([Role.Customer], undefined);
    expect(new RolesGuard(reflector).canActivate(ctx)).toBe(true);
  });

  it('allows a user holding one of the required roles', () => {
    const { ctx, reflector } = contextWith([Role.Customer, Role.Worker], [Role.Worker]);
    expect(new RolesGuard(reflector).canActivate(ctx)).toBe(true);
  });

  it('blocks a customer from an admin route', () => {
    const { ctx, reflector } = contextWith([Role.Customer], [Role.OpsAdmin]);
    expect(() => new RolesGuard(reflector).canActivate(ctx)).toThrow(AppError);
  });

  it('lets super_admin through any staff route', () => {
    const { ctx, reflector } = contextWith([Role.SuperAdmin], [Role.Analyst]);
    expect(new RolesGuard(reflector).canActivate(ctx)).toBe(true);
  });

  it('does NOT let super_admin act as a worker without the worker role', () => {
    const { ctx, reflector } = contextWith([Role.SuperAdmin], [Role.Worker]);
    expect(() => new RolesGuard(reflector).canActivate(ctx)).toThrow(AppError);
  });

  it('blocks anonymous callers on role-protected routes', () => {
    const { ctx, reflector } = contextWith(undefined, [Role.Customer]);
    expect(() => new RolesGuard(reflector).canActivate(ctx)).toThrow(AppError);
  });
});
