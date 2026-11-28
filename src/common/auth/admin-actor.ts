import type { Request } from 'express';
import type { AuthUser } from './auth-user';

/** Who made an admin change, for the audit log. */
export interface AdminActor {
  adminId: string;
  ip?: string;
}

export const adminActor = (me: AuthUser, req: Request): AdminActor => ({ adminId: me.id, ip: req.ip });
