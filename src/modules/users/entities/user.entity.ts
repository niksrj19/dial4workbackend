import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Role } from '../../../common/auth/role.enum';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 120, nullable: true })
  name: string | null;

  @Column({ type: 'varchar', length: 16, nullable: true, unique: true })
  phone: string | null;

  @Column({ name: 'phone_verified_at', type: 'timestamptz', nullable: true })
  phoneVerifiedAt: Date | null;

  @Column({ type: 'varchar', length: 254, nullable: true, unique: true })
  email: string | null;

  /** Set when the email came from Google sign-in: it can't be changed or removed in the app. */
  @Column({ name: 'email_verified_at', type: 'timestamptz', nullable: true })
  emailVerifiedAt: Date | null;

  @Column({ name: 'photo_url', type: 'text', nullable: true })
  photoUrl: string | null;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  roles: Role[];

  /** Carried in every access token; raising it signs the person out everywhere at once. */
  /** Never written by save() (a stale copy must not undo a sign-out); only endAllSessions() raises it. */
  @Column({ name: 'session_version', type: 'int', default: 0, insert: false, update: false })
  sessionVersion: number;

  /** Where this person looks for workers (customers). Set from home/search, changeable in Account. */
  @Column({ name: 'state_id', type: 'int', nullable: true })
  stateId: number | null;

  @Column({ name: 'city_id', type: 'int', nullable: true })
  cityId: number | null;

  @Column({ name: 'preferred_language', type: 'varchar', length: 2, default: 'hi' })
  preferredLanguage: 'hi' | 'en';

  @Column({ type: 'varchar', length: 16, default: 'active' })
  status: 'active' | 'suspended';

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
