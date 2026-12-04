import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { activeUserKey } from '../../common/auth/jwt-auth.guard';
import { Role, STAFF_ROLES } from '../../common/auth/role.enum';
import { CacheService } from '../../common/cache/cache.service';
import { DomainEvents, WorkerChanged } from '../../common/events/domain-events';
import { AppError } from '../../common/errors/app-error';
import { maskPhone } from '../../common/util/phone';
import { AuditService } from '../audit/audit.service';
import { TokenService } from '../auth/services/token.service';
import { UsersService } from '../users/users.service';
import { WorkersService } from '../workers/workers.service';

@Injectable()
export class AdminService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly users: UsersService,
    private readonly tokens: TokenService,
    private readonly workers: WorkersService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
    private readonly cache: CacheService,
  ) {}

  /** Lists show masked phone numbers; the full number is only on the detail page. */
  async listUsers(opts: { role?: Role; q?: string; limit: number; offset: number }) {
    const [rows, total] = await this.users.search(opts);
    return {
      items: rows.map((u) => ({ ...this.users.toMe(u), phone: u.phone ? maskPhone(u.phone) : null, status: u.status, createdAt: u.createdAt })),
      total,
      limit: opts.limit,
      offset: opts.offset,
    };
  }

  async userDetail(userId: string, adminId: string, ip?: string) {
    const user = await this.users.getById(userId);
    await this.audit.record({ adminId, action: 'user.view', targetType: 'user', targetId: userId, ip });
    const profile = await this.workers.findProfile(userId);
    return { ...this.users.toMe(user), status: user.status, createdAt: user.createdAt, workerProfile: profile };
  }

  /** Suspending logs the person out everywhere and removes them from search immediately. */
  async setStatus(userId: string, status: 'active' | 'suspended', adminId: string, reason?: string, ip?: string) {
    if (userId === adminId) throw AppError.forbidden({ reason: 'cannot_change_own_status' });
    const user = await this.users.setStatus(userId, status);
    if (status === 'suspended') await this.tokens.revokeAllForUser(userId);
    this.cache.clear(activeUserKey(userId));
    if (user.roles.includes(Role.Worker)) {
      await this.events.emitAsync(DomainEvents.WorkerChanged, { workerId: userId, reason: 'status' } satisfies WorkerChanged);
    }
    await this.audit.record({ adminId, action: `user.${status}`, targetType: 'user', targetId: userId, meta: { reason }, ip });
    return { id: user.id, status: user.status };
  }

  async setStaffRoles(userId: string, roles: Role[], adminId: string, ip?: string) {
    if (userId === adminId && !roles.includes(Role.SuperAdmin)) {
      throw AppError.forbidden({ reason: 'cannot_remove_own_super_admin' });
    }
    const user = await this.users.setStaffRoles(userId, roles);
    await this.tokens.revokeAllForUser(userId); // signed out everywhere at once; new roles from the next login
    await this.audit.record({ adminId, action: 'user.roles', targetType: 'user', targetId: userId, meta: { roles }, ip });
    return this.users.toMe(user);
  }

  async setWorkerArea(workerId: string, areaId: number, adminId: string, ip?: string) {
    const result = await this.workers.adminSetArea(workerId, areaId);
    await this.audit.record({ adminId, action: 'worker.area', targetType: 'worker', targetId: workerId, meta: { areaId }, ip });
    return result;
  }

  async auditLog(limit: number, offset: number, adminId?: string) {
    const [items, total] = await this.audit.list(limit, offset, adminId);
    return { items, total, limit, offset };
  }

  /** Simple fraud signals for the ops team to look at. */
  async fraudSignals() {
    const sharedDevices = await this.db.query(
      `SELECT device_id AS "deviceId", count(DISTINCT user_id)::int AS accounts, array_agg(DISTINCT user_id) AS "userIds"
       FROM user_devices GROUP BY device_id HAVING count(DISTINCT user_id) >= 3
       ORDER BY accounts DESC LIMIT 50`,
    );
    const heavyRevealers = await this.db.query(
      `SELECT customer_id AS "customerId", count(*)::int AS reveals
       FROM contact_leads WHERE revealed_at > now() - interval '24 hours'
       GROUP BY customer_id HAVING count(*) >= 15 ORDER BY reveals DESC LIMIT 50`,
    );
    const reviewBursts = await this.db.query(
      `SELECT worker_id AS "workerId", count(*)::int AS reviews
       FROM reviews WHERE created_at > now() - interval '24 hours'
       GROUP BY worker_id HAVING count(*) >= 5 ORDER BY reviews DESC LIMIT 50`,
    );
    return { sharedDevices, heavyRevealers, reviewBursts };
  }

  /**
   * Super admin: remove a user and everything they created (profile, leads, reviews, devices, …).
   * Refused for staff, for yourself, and for anyone with a real payment on record — money records
   * must stay, so those users can only be disabled.
   */
  async deleteUser(userId: string, adminId: string, reason: string, ip?: string) {
    if (userId === adminId) throw AppError.forbidden({ reason: 'cannot_delete_self' });
    const user = await this.users.findById(userId);
    if (!user) throw AppError.notFound({ entity: 'user' });
    if (user.roles.some((r) => (STAFF_ROLES as readonly Role[]).includes(r))) throw AppError.forbidden({ reason: 'cannot_delete_staff' });
    const [{ paid }] = await this.db.query(
      `SELECT count(*)::int AS paid FROM payments WHERE worker_id = $1 AND status IN ('paid', 'review', 'refund_pending', 'refunded')`,
      [userId],
    );
    if (paid > 0) throw new AppError('USER_HAS_PAYMENTS', HttpStatus.CONFLICT, { payments: paid });

    await this.db.transaction(async (em) => {
      const q = (sql: string) => em.query(sql, [userId]);
      await q(`DELETE FROM review_reports WHERE reported_by = $1`);
      await q(`DELETE FROM reviews WHERE customer_id = $1 OR worker_id = $1
               OR lead_id IN (SELECT id FROM contact_leads WHERE customer_id = $1 OR worker_id = $1)`);
      await q(`DELETE FROM contact_leads WHERE customer_id = $1 OR worker_id = $1`);
      await q(`DELETE FROM payments WHERE worker_id = $1`); // only unpaid orders can be left here
      await q(`DELETE FROM subscriptions WHERE worker_id = $1`);
      await q(`DELETE FROM worker_daily_stats WHERE worker_id = $1`);
      await q(`DELETE FROM events WHERE user_id = $1 OR worker_id = $1`);
      // Referral codes keep working for others: the owner link is cleared by the database.
      await q(`DELETE FROM users WHERE id = $1`); // devices, tokens, profile, skills, consents… cascade
    });
    this.cache.clear(activeUserKey(userId));
    await this.events.emitAsync(DomainEvents.WorkerChanged, { workerId: userId, reason: 'status' } satisfies WorkerChanged).catch(() => undefined);
    await this.audit.record({ adminId, action: 'user.delete', targetType: 'user', targetId: userId, meta: { reason, roles: user.roles }, ip });
    return { id: userId, deleted: true };
  }
}
