/**
 * Every account has one or more roles.
 * - customer / worker: self-selected after login (a person can be both).
 * - ops_admin / analyst / super_admin: staff roles, only a super_admin can grant them.
 */
export enum Role {
  Customer = 'customer',
  Worker = 'worker',
  OpsAdmin = 'ops_admin',
  Analyst = 'analyst',
  SuperAdmin = 'super_admin',
}

export const SELF_SERVICE_ROLES = [Role.Customer, Role.Worker] as const;
export const STAFF_ROLES = [Role.OpsAdmin, Role.Analyst, Role.SuperAdmin] as const;

/** Convenience groups used in @Roles(...) */
export const ANY_STAFF = [...STAFF_ROLES];
export const OPS_OR_SUPER = [Role.OpsAdmin, Role.SuperAdmin];
export const ANALYTICS_READERS = [Role.Analyst, Role.OpsAdmin, Role.SuperAdmin];
