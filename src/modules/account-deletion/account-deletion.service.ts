import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { Role, STAFF_ROLES } from '../../common/auth/role.enum';
import { DomainEvents, WorkerChanged } from '../../common/events/domain-events';
import { AppError } from '../../common/errors/app-error';
import { ObjectStorage } from '../storage/object-storage';
import { UsersService } from '../users/users.service';

/** Payment statuses that are money records we must keep (tax/accounting), even after an account is deleted. */
const KEPT_PAYMENTS = `('paid', 'review', 'refund_pending', 'refunded')`;

/**
 * A person deletes their own account (Play Store requires this).
 *
 * - Without payments: the account and everything about it is deleted.
 * - With payments: the payment records stay (accounting law), but everything that identifies the person is
 *   removed (name, phone, email, photo, area, skills, reviews, contacts…), and the account can't sign in again.
 *
 * Either way they are signed out everywhere at once, and signing in later with the same Google account
 * starts a brand-new, empty account.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly users: UsersService,
    private readonly storage: ObjectStorage,
    private readonly events: EventEmitter2,
  ) {}

  async deleteOwnAccount(userId: string) {
    const user = await this.users.findById(userId);
    if (!user) throw AppError.notFound({ entity: 'user' });
    // Staff accounts are removed by a super admin, so nobody locks the team out by accident.
    if (user.roles.some((r) => (STAFF_ROLES as readonly Role[]).includes(r))) throw AppError.forbidden({ reason: 'staff_cannot_self_delete' });

    const [{ kept }] = await this.db.query(`SELECT count(*)::int AS kept FROM payments WHERE worker_id = $1 AND status IN ${KEPT_PAYMENTS}`, [userId]);
    const contacts = [user.phone, user.email].filter((v): v is string => !!v);

    await this.db.transaction(async (em) => {
      await this.removeActivity(em, userId, contacts);
      if (kept > 0) await this.anonymise(em, userId);
      else await em.query(`DELETE FROM users WHERE id = $1`, [userId]); // profile, skills, devices, consents… cascade
    });

    if (kept > 0) await this.users.endAllSessions(userId); // anonymised row stays: old tokens must stop working
    else this.users.forgetCachedAccount(userId); // row is gone: the guard refuses on its next look-up

    await this.deletePhoto(user.photoUrl);
    await this.events.emitAsync(DomainEvents.WorkerChanged, { workerId: userId, reason: 'status' } satisfies WorkerChanged).catch(() => undefined);
    return { deleted: true, keptPaymentRecords: kept > 0 };
  }

  /** What every deletion removes: their activity, messages and sign-in data. */
  private async removeActivity(em: EntityManager, userId: string, contacts: string[]) {
    const q = (sql: string) => em.query(sql, [userId]);
    await q(`DELETE FROM review_reports WHERE reported_by = $1`);
    await q(`DELETE FROM reviews WHERE customer_id = $1 OR worker_id = $1
             OR lead_id IN (SELECT id FROM contact_leads WHERE customer_id = $1 OR worker_id = $1)`);
    await q(`DELETE FROM contact_leads WHERE customer_id = $1 OR worker_id = $1`);
    await q(`DELETE FROM payments WHERE worker_id = $1 AND status NOT IN ${KEPT_PAYMENTS}`); // unpaid orders
    await q(`DELETE FROM subscriptions s WHERE s.worker_id = $1 AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.subscription_id = s.id)`);
    await q(`DELETE FROM worker_daily_stats WHERE worker_id = $1`);
    await q(`DELETE FROM events WHERE user_id = $1 OR worker_id = $1`);
    if (contacts.length) {
      await em.query(`DELETE FROM message_logs WHERE recipient = ANY($1)`, [contacts]);
      await em.query(`DELETE FROM otp_requests WHERE phone = ANY($1)`, [contacts]);
    }
  }

  /** Has payment records: keep the rows those records point to, but nothing that identifies the person. */
  private async anonymise(em: EntityManager, userId: string) {
    const q = (sql: string) => em.query(sql, [userId]);
    for (const table of ['auth_identities', 'refresh_tokens', 'user_devices', 'agreement_acceptances', 'consents', 'notifications', 'otp_requests']) {
      await q(`DELETE FROM ${table} WHERE user_id = $1`);
    }
    await q(`DELETE FROM referrals WHERE referred_user_id = $1`);
    await q(`UPDATE referral_codes SET owner_user_id = NULL WHERE owner_user_id = $1`);
    await q(`DELETE FROM lead_bonuses WHERE worker_id = $1`);
    await q(`DELETE FROM worker_skills WHERE worker_id = $1`);
    await q(`DELETE FROM worker_search WHERE worker_id = $1`);
    // The profile row stays only because subscriptions point to it; everything in it that says who or where is cleared.
    await q(`UPDATE worker_profiles SET bio = NULL, state_id = NULL, city_id = NULL, area_id = NULL, location = NULL,
               is_listed = false, is_available = false, updated_at = now() WHERE user_id = $1`);
    await q(`UPDATE users SET name = NULL, phone = NULL, phone_verified_at = NULL, email = NULL, email_verified_at = NULL,
               photo_url = NULL, roles = '{}', state_id = NULL, city_id = NULL, status = 'suspended', updated_at = now()
             WHERE id = $1`);
  }

  private async deletePhoto(photoUrl: string | null) {
    const key = photoUrl && this.storage.configured ? this.storage.keyFromPublicUrl(photoUrl) : null;
    if (!key) return;
    await this.storage.delete(key).catch((err) => this.logger.warn(`Could not delete photo ${key}: ${String(err)}`));
  }
}
