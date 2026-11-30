import { HttpStatus, Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, EntityManager } from "typeorm";
import { AppError } from "../../common/errors/app-error";
import { SettingsService } from "../settings/settings.service";

export type CreditSource = "free" | "plan" | "free_mode";

/** A worker's lead allowance right now. */
export interface Entitlement {
  paymentsEnabled: boolean;
  /** The plan covering today, if any. */
  activePlan: {
    subscriptionId: string;
    planCode: string;
    nameEn: string;
    nameHi: string;
    startsAt: Date;
    endsAt: Date;
  } | null;
  /** End of the last paid day, counting plans bought on top of each other. */
  paidUntil: Date | null;
  freeTotal: number;
  bonusLeads: number;
  freeUsed: number;
  freeLeft: number;
  /** Can customers see and call this worker? */
  hasAccess: boolean;
}

/**
 * The lead rules (payments on):
 *  - every worker gets `free_leads_total` free leads once (admin setting, 50 at launch),
 *    plus bonus leads from referrals (never expire);
 *  - while a plan covers today, leads are unlimited and nothing is counted;
 *  - with no plan and no free leads left, the worker is hidden from search and cannot be revealed.
 * Payments off: everyone is free and unlimited, nothing is counted.
 */
@Injectable()
export class EntitlementsService {
  constructor(
    private readonly settings: SettingsService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  async status(
    workerId: string,
    em: EntityManager = this.db.manager,
  ): Promise<Entitlement> {
    const [paymentsEnabled, freeTotal] = await Promise.all([
      this.settings.get("payments_enabled"),
      this.settings.get("free_leads_total"),
    ]);
    // One after another: inside a transaction they share a single connection.
    const plans = await em.query(
      `SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", p.code, p.name_en AS "nameEn", p.name_hi AS "nameHi"
         FROM subscriptions s JOIN plans p ON p.id = s.plan_id
         WHERE s.worker_id = $1 AND s.status = 'active' AND s.ends_at > now()
         ORDER BY s.starts_at`,
      [workerId],
    );
    const [{ bonus }] = await em.query(
      `SELECT COALESCE(sum(leads), 0)::int AS bonus FROM lead_bonuses WHERE worker_id = $1`,
      [workerId],
    );
    const [{ used }] = await em.query(
      `SELECT count(*)::int AS used FROM contact_leads WHERE worker_id = $1 AND credit_source = 'free'`,
      [workerId],
    );
    const now = Date.now();
    const current = (
      plans as {
        id: string;
        startsAt: Date;
        endsAt: Date;
        code: string;
        nameEn: string;
        nameHi: string;
      }[]
    ).find((p) => new Date(p.startsAt).getTime() <= now);
    const paidUntil = plans.length
      ? new Date(plans[plans.length - 1].endsAt)
      : null;
    const freeLeft = Math.max(0, freeTotal + bonus - used);
    const activePlan = current
      ? {
          subscriptionId: current.id,
          planCode: current.code,
          nameEn: current.nameEn,
          nameHi: current.nameHi,
          startsAt: new Date(current.startsAt),
          endsAt: new Date(current.endsAt),
        }
      : null;
    return {
      paymentsEnabled,
      activePlan,
      paidUntil,
      freeTotal,
      bonusLeads: bonus,
      freeUsed: used,
      freeLeft,
      hasAccess: !paymentsEnabled || !!activePlan || freeLeft > 0,
    };
  }

  async hasAccess(workerId: string): Promise<boolean> {
    if (!(await this.settings.get("payments_enabled"))) return true;
    return (await this.status(workerId)).hasAccess;
  }

  /**
   * Must run inside the caller's transaction so the credit is only used if the lead is created.
   * Locks the worker's profile row so two reveals at the same moment can't both take the last free lead.
   */
  async consumeLeadCredit(
    workerId: string,
    em: EntityManager,
  ): Promise<{ source: CreditSource; freeLeftAfter: number | null }> {
    if (!(await this.settings.get("payments_enabled")))
      return { source: "free_mode", freeLeftAfter: null };
    await em.query(
      `SELECT 1 FROM worker_profiles WHERE user_id = $1 FOR UPDATE`,
      [workerId],
    );
    const s = await this.status(workerId, em);
    if (s.activePlan) return { source: "plan", freeLeftAfter: null };
    if (s.freeLeft > 0)
      return { source: "free", freeLeftAfter: s.freeLeft - 1 };
    throw new AppError("NO_LEAD_CREDITS", HttpStatus.CONFLICT);
  }
}
