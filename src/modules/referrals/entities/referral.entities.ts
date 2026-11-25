import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type ReferralCodeType = 'worker' | 'campaign' | 'agent';
export type AcquisitionChannel = 'friend' | 'whatsapp' | 'poster' | 'field_agent' | 'social' | 'partner' | 'other';

/**
 * A code people can enter at sign-up.
 * - worker: every worker's personal invite code (owner_user_id = the worker)
 * - campaign: posters, WhatsApp groups, partners (created by admin)
 * - agent: a field agent's code (created by admin, label = agent name)
 */
@Entity('referral_codes')
export class ReferralCode {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 32 })
  code: string;

  @Column({ type: 'varchar', length: 16 })
  type: ReferralCodeType;

  @Column({ name: 'owner_user_id', type: 'uuid', nullable: true })
  ownerUserId: string | null;

  @Column({ type: 'varchar', length: 24, nullable: true })
  channel: AcquisitionChannel | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  label: string | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** How one person came to the platform. One row per user, written once. */
@Entity('referrals')
export class Referral {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'referred_user_id', type: 'uuid' })
  referredUserId: string;

  @Column({ name: 'code_id', type: 'uuid', nullable: true })
  codeId: string | null;

  @Column({ name: 'referrer_user_id', type: 'uuid', nullable: true })
  referrerUserId: string | null;

  @Column({ type: 'varchar', length: 24 })
  channel: AcquisitionChannel;

  /** True when no code was entered and the person picked "how did you hear about us". */
  @Column({ name: 'self_reported', type: 'boolean', default: false })
  selfReported: boolean;

  /** Set when a referred worker completes onboarding and becomes visible in search. */
  @Column({ name: 'qualified_at', type: 'timestamptz', nullable: true })
  qualifiedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
