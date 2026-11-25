import { Column, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Third-party keys entered by an admin (e.g. Razorpay), encrypted with AES-256-GCM. */
@Entity('integration_secrets')
export class IntegrationSecret {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 32 })
  provider: string;

  @Column({ type: 'varchar', length: 8 })
  mode: 'test' | 'live';

  @Column({ type: 'varchar', length: 32 })
  name: string;

  @Column({ type: 'text' })
  ciphertext: string;

  @Column({ type: 'varchar', length: 32 })
  iv: string;

  @Column({ name: 'auth_tag', type: 'varchar', length: 32 })
  authTag: string;

  @Column({ type: 'varchar', length: 4 })
  last4: string;

  @Column({ name: 'updated_by', type: 'uuid', nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
