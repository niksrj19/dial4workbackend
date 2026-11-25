import { HttpStatus, Injectable } from '@nestjs/common';
import { EntityManager, MoreThan } from 'typeorm';
import { AppError } from '../../common/errors/app-error';
import { SettingsService } from '../settings/settings.service';
import { Subscription } from './entities/payment.entities';

/**
 * Decides whether a worker may receive one more lead. While payments are switched off
 * every worker is free and unlimited — no credits are ever touched.
 */
@Injectable()
export class EntitlementsService {
  constructor(private readonly settings: SettingsService) {}

  /**
   * Must run inside the caller's transaction (`em`) so the credit is only spent if the
   * lead is actually created. Locks the subscription row to stop double-spending.
   */
  async consumeLeadCredit(workerId: string, em: EntityManager): Promise<{ charged: boolean; source: 'free_mode' | 'plan' | 'free_quota' }> {
    if (!(await this.settings.get('payments_enabled'))) return { charged: false, source: 'free_mode' };

    const sub = await em.getRepository(Subscription).findOne({
      where: { workerId, status: 'active', endsAt: MoreThan(new Date()) },
      order: { endsAt: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
    if (sub) {
      if (sub.creditsLeft === null) return { charged: false, source: 'plan' };
      if (sub.creditsLeft > 0) {
        sub.creditsLeft -= 1;
        await em.save(sub);
        return { charged: true, source: 'plan' };
      }
    }

    const freeQuota = await this.settings.get('free_leads_per_month');
    const [{ count }] = await em.query(
      `SELECT count(*)::int AS count FROM contact_leads
       WHERE worker_id = $1 AND revealed_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`,
      [workerId],
    );
    if (count < freeQuota) return { charged: false, source: 'free_quota' };
    throw new AppError('NO_LEAD_CREDITS', HttpStatus.CONFLICT);
  }
}
