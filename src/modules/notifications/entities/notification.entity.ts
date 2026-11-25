import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** In-app inbox item, stored in both languages so the app can switch instantly. */
@Entity('notifications')
export class Notification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 48 })
  type: string;

  @Column({ name: 'title_en', type: 'varchar', length: 160 })
  titleEn: string;

  @Column({ name: 'title_hi', type: 'varchar', length: 160 })
  titleHi: string;

  @Column({ name: 'body_en', type: 'varchar', length: 500, nullable: true })
  bodyEn: string | null;

  @Column({ name: 'body_hi', type: 'varchar', length: 500, nullable: true })
  bodyHi: string | null;

  @Column({ type: 'jsonb', default: {} })
  data: Record<string, unknown>;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
