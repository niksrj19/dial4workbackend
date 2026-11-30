import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type LeadOutcome = 'hired' | 'not_hired' | 'not_reached';

/**
 * Created when a customer taps "Show number". It is the proof that a real contact happened,
 * and the only thing a review can be attached to.
 */
@Entity('contact_leads')
export class ContactLead {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId: string;

  @Column({ name: 'worker_id', type: 'uuid' })
  workerId: string;

  @Column({ name: 'skill_id', type: 'int' })
  skillId: number;

  @Column({ name: 'area_id', type: 'int', nullable: true })
  areaId: number | null;

  @Column({ name: 'revealed_at', type: 'timestamptz', default: () => 'now()' })
  revealedAt: Date;

  /** Which allowance this lead used: free (the 50 + bonus), plan, or free_mode (payments off). */
  @Column({ name: 'credit_source', type: 'varchar', length: 10, nullable: true })
  creditSource: 'free' | 'plan' | 'free_mode' | null;

  @Column({ name: 'customer_outcome', type: 'varchar', length: 16, nullable: true })
  customerOutcome: LeadOutcome | null;

  @Column({ name: 'outcome_at', type: 'timestamptz', nullable: true })
  outcomeAt: Date | null;

  @Column({ name: 'worker_confirmed', type: 'boolean', nullable: true })
  workerConfirmed: boolean | null;

  @Column({ name: 'worker_confirmed_at', type: 'timestamptz', nullable: true })
  workerConfirmedAt: Date | null;

  @Column({ name: 'followup_sent_at', type: 'timestamptz', nullable: true })
  followupSentAt: Date | null;
}
