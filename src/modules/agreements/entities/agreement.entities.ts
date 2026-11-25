import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type AgreementType = 'worker_partner' | 'privacy';
export type ConsentPurpose = 'show_phone' | 'show_photo' | 'analytics' | 'marketing_email';

/** A published, versioned agreement text in one language. Never edited — publish a new version. */
@Entity('agreements')
export class Agreement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 32 })
  type: AgreementType;

  @Column({ type: 'varchar', length: 16 })
  version: string;

  @Column({ type: 'varchar', length: 2 })
  language: 'hi' | 'en';

  /** The 5–6 short points shown (and read aloud) on the agreement screen. */
  @Column({ type: 'jsonb', default: [] })
  summary: string[];

  @Column({ type: 'text' })
  content: string;

  /** sha256 of the exact text, stored again on each acceptance as proof of what was shown. */
  @Column({ name: 'content_hash', type: 'varchar', length: 64 })
  contentHash: string;

  @Column({ name: 'is_current', type: 'boolean', default: false })
  isCurrent: boolean;

  @Column({ name: 'published_by', type: 'uuid', nullable: true })
  publishedBy: string | null;

  @Column({ name: 'published_at', type: 'timestamptz', default: () => 'now()' })
  publishedAt: Date;
}

/** Append-only proof that a person accepted a specific text. */
@Entity('agreement_acceptances')
export class AgreementAcceptance {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ name: 'agreement_id', type: 'uuid' })
  agreementId: string;

  @Column({ name: 'content_hash', type: 'varchar', length: 64 })
  contentHash: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @Column({ name: 'user_agent', type: 'text', nullable: true })
  userAgent: string | null;

  @Column({ name: 'accepted_at', type: 'timestamptz', default: () => 'now()' })
  acceptedAt: Date;
}

/** Separate, withdrawable permissions (DPDP): one row per purpose. */
@Entity('consents')
export class Consent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 32 })
  purpose: ConsentPurpose;

  @Column({ type: 'boolean' })
  granted: boolean;

  @Column({ name: 'granted_at', type: 'timestamptz', nullable: true })
  grantedAt: Date | null;

  @Column({ name: 'withdrawn_at', type: 'timestamptz', nullable: true })
  withdrawnAt: Date | null;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
