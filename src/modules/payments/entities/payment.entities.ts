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

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

@Entity('payments')
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'subscription_id', type: 'uuid' })
  subscriptionId: string;

  @Column({ name: 'worker_id', type: 'uuid' })
  workerId: string;

  @Column({ name: 'razorpay_order_id', type: 'varchar', length: 64 })
  razorpayOrderId: string;

  @Column({ name: 'razorpay_payment_id', type: 'varchar', length: 64, nullable: true })
  razorpayPaymentId: string | null;

  @Column({ name: 'amount_paise', type: 'int' })
  amountPaise: number;

  @Column({ type: 'varchar', length: 3, default: 'INR' })
  currency: string;

  @Column({ type: 'varchar', length: 16, default: 'created' })
  status: 'created' | 'paid' | 'failed';

  @Column({ type: 'jsonb', nullable: true })
  raw: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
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
