import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { GeoPoint } from '../../locations/entities/location.entities';

export type ExperienceBand = 'lt1' | '1-3' | '3-5' | '5-10' | '10+';

@Entity('worker_profiles')
export class WorkerProfile {
  /** Same id as the user — one profile per worker account. */
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  bio: string | null;

  @Column({ name: 'experience_band', type: 'varchar', length: 8, nullable: true })
  experienceBand: ExperienceBand | null;

  @Column({ name: 'state_id', type: 'int', nullable: true })
  stateId: number | null;

  @Column({ name: 'city_id', type: 'int', nullable: true })
  cityId: number | null;

  @Column({ name: 'area_id', type: 'int', nullable: true })
  areaId: number | null;

  /** Phase 1: the centre of the chosen area (no GPS). */
  @Column({ type: 'geography', spatialFeatureType: 'Point', srid: 4326, nullable: true })
  location: GeoPoint | null;

  @Column({ name: 'travel_radius_km', type: 'smallint', default: 10 })
  travelRadiusKm: number;

  @Column({ name: 'is_available', type: 'boolean', default: true })
  isAvailable: boolean;

  /** True only when every listing rule passes (set by the search indexer through WorkersService.applyListing). */
  @Column({ name: 'is_listed', type: 'boolean', default: false })
  isListed: boolean;

  @Column({ name: 'listed_at', type: 'timestamptz', nullable: true })
  listedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

@Entity('worker_skills')
export class WorkerSkill {
  @PrimaryColumn({ name: 'worker_id', type: 'uuid' })
  workerId: string;

  @PrimaryColumn({ name: 'skill_id', type: 'int' })
  skillId: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
