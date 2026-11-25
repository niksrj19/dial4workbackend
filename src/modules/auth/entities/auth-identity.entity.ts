import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** One row per login method of an account: its phone number and/or its Google account. */
@Entity('auth_identities')
export class AuthIdentity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 16 })
  provider: 'phone' | 'google';

  /** E.164 phone for "phone", Google `sub` for "google". */
  @Column({ name: 'provider_uid', type: 'varchar', length: 255 })
  providerUid: string;

  @Column({ name: 'verified_at', type: 'timestamptz', default: () => 'now()' })
  verifiedAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
