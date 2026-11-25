import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('reviews')
export class Review {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** One review per lead (unique in the database). */
  @Column({ name: 'lead_id', type: 'uuid' })
  leadId: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId: string;

  @Column({ name: 'worker_id', type: 'uuid' })
  workerId: string;

  @Column({ type: 'smallint' })
  stars: number;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  tags: string[];

  @Column({ type: 'varchar', length: 1000, nullable: true })
  comment: string | null;

  /** Both customer ("hired") and worker ("did the job") confirmed. */
  @Column({ name: 'is_verified', type: 'boolean', default: false })
  isVerified: boolean;

  @Column({ type: 'numeric', precision: 3, scale: 2, default: 0.6, transformer: { to: (v: number) => v, from: (v: string) => Number(v) } })
  weight: number;

  @Column({ type: 'varchar', length: 16, default: 'published' })
  status: 'published' | 'hidden';

  @Column({ name: 'worker_reply', type: 'varchar', length: 1000, nullable: true })
  workerReply: string | null;

  @Column({ name: 'worker_replied_at', type: 'timestamptz', nullable: true })
  workerRepliedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'edited_at', type: 'timestamptz', nullable: true })
  editedAt: Date | null;
}

@Entity('review_reports')
export class ReviewReport {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'review_id', type: 'uuid' })
  reviewId: string;

  @Column({ name: 'reported_by', type: 'uuid' })
  reportedBy: string;

  @Column({ type: 'varchar', length: 500 })
  reason: string;

  @Column({ type: 'varchar', length: 16, default: 'open' })
  status: 'open' | 'kept' | 'hidden';

  @Column({ name: 'resolved_by', type: 'uuid', nullable: true })
  resolvedBy: string | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
