import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity('plans')
export class Plan {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 32 })
  code: string;

  @Column({ name: 'name_en', type: 'varchar', length: 80 })
  nameEn: string;

  @Column({ name: 'name_hi', type: 'varchar', length: 80 })
  nameHi: string;

  /** Money is always integer paise — never floats. */
  @Column({ name: 'price_paise', type: 'int' })
  pricePaise: number;

  @Column({ name: 'duration_days', type: 'int' })
  durationDays: number;

  /** null = unlimited leads during the plan. */
  @Column({ name: 'lead_credits', type: 'int', nullable: true })
  leadCredits: number | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('subscriptions')
export class Subscription {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'worker_id', type: 'uuid' })
  workerId: string;

  @Column({ name: 'plan_id', type: 'int' })
  planId: number;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: 'pending' | 'active' | 'expired' | 'cancelled';

  @Column({ name: 'starts_at', type: 'timestamptz', nullable: true })
  startsAt: Date | null;

  @Column({ name: 'ends_at', type: 'timestamptz', nullable: true })
  endsAt: Date | null;

  @Column({ name: 'credits_left', type: 'int', nullable: true })
  creditsLeft: number | null;

  /** When the "your plan ends in 3 days" reminder went out. */
  @Column({ name: 'reminded_at', type: 'timestamptz', nullable: true })
  remindedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

export type PaymentStatus = 'created' | 'paid' | 'failed' | 'expired' | 'review' | 'refund_pending' | 'refunded';

/**
 * One Razorpay order. created → paid (checkout, webhook or the confirmation job) | failed |
 * expired (abandoned) | review (unclear after 3 checks — admin decides). paid → refund_pending →
 * refunded (admin only).
 */
@Entity('payments')
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'subscription_id', type: 'uuid' })
  subscriptionId: string;

  @Column({ name: 'worker_id', type: 'uuid' })
  workerId: string;

  @Column({ name: 'plan_id', type: 'int', nullable: true })
  planId: number | null;

  @Column({ name: 'razorpay_order_id', type: 'varchar', length: 64 })
  razorpayOrderId: string;

  @Column({ name: 'razorpay_payment_id', type: 'varchar', length: 64, nullable: true })
  razorpayPaymentId: string | null;

  @Column({ name: 'amount_paise', type: 'int' })
  amountPaise: number;

  @Column({ type: 'varchar', length: 3, default: 'INR' })
  currency: string;

  @Column({ type: 'varchar', length: 16, default: 'created' })
  status: PaymentStatus;

  @Column({ type: 'jsonb', nullable: true })
  raw: Record<string, unknown> | null;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  /** Confirmation checks with Razorpay so far (at most 3). */
  @Column({ name: 'check_attempts', type: 'int', default: 0 })
  checkAttempts: number;

  @Column({ name: 'next_check_at', type: 'timestamptz', nullable: true })
  nextCheckAt: Date | null;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @Column({ name: 'refund_id', type: 'varchar', length: 64, nullable: true })
  refundId: string | null;

  @Column({ name: 'refunded_at', type: 'timestamptz', nullable: true })
  refundedAt: Date | null;

  @Column({ name: 'refund_reason', type: 'text', nullable: true })
  refundReason: string | null;

  @Column({ name: 'refunded_by', type: 'uuid', nullable: true })
  refundedBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

/** What happened to a payment, in order — shown to admins. */
@Entity('payment_events')
export class PaymentEvent {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'payment_id', type: 'uuid' })
  paymentId: string;

  /** order_created, checkout_verified, webhook, check, paid, failed, expired, review, refund_*, … */
  @Column({ type: 'varchar', length: 32 })
  type: string;

  /** Who reported it: checkout | webhook | job | admin | system */
  @Column({ type: 'varchar', length: 16 })
  source: string;

  @Column({ type: 'jsonb', nullable: true })
  detail: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** Extra free leads (e.g. a referred worker went live). Never expire. */
@Entity('lead_bonuses')
export class LeadBonus {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'worker_id', type: 'uuid' })
  workerId: string;

  @Column({ name: 'referral_id', type: 'uuid', nullable: true })
  referralId: string | null;

  @Column({ type: 'int' })
  leads: number;

  @Column({ type: 'varchar', length: 24, default: 'referral' })
  reason: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** Double-entry record of money movements. Every payment writes balanced rows. */
@Entity('ledger_entries')
export class LedgerEntry {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'payment_id', type: 'uuid' })
  paymentId: string;

  @Column({ type: 'varchar', length: 32 })
  account: string;

  @Column({ type: 'varchar', length: 6 })
  direction: 'debit' | 'credit';

  @Column({ name: 'amount_paise', type: 'int' })
  amountPaise: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
