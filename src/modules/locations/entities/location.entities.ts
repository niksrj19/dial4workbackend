import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export interface GeoPoint {
  type: 'Point';
  coordinates: [number, number]; // [lng, lat]
}

@Entity('countries')
export class Country {
  @PrimaryGeneratedColumn()
  id: number;

  /** ISO code, e.g. IN. */
  @Column({ type: 'varchar', length: 3 })
  code: string;

  @Column({ name: 'name_en', type: 'varchar', length: 80 })
  nameEn: string;

  @Column({ name: 'name_hi', type: 'varchar', length: 80 })
  nameHi: string;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('states')
export class State {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'country_id', type: 'int' })
  countryId: number;

  @Column({ type: 'varchar', length: 8 })
  code: string;

  @Column({ name: 'name_en', type: 'varchar', length: 80 })
  nameEn: string;

  @Column({ name: 'name_hi', type: 'varchar', length: 80 })
  nameHi: string;

  /** Hidden from pickers when false; existing workers keep it. */
  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('cities')
export class City {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'state_id', type: 'int' })
  stateId: number;

  @Column({ name: 'name_en', type: 'varchar', length: 80 })
  nameEn: string;

  @Column({ name: 'name_hi', type: 'varchar', length: 80 })
  nameHi: string;

  /** Hidden from pickers when false; existing workers keep it. */
  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('areas')
export class Area {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'city_id', type: 'int' })
  cityId: number;

  @Column({ name: 'name_en', type: 'varchar', length: 120 })
  nameEn: string;

  @Column({ name: 'name_hi', type: 'varchar', length: 120 })
  nameHi: string;

  /** Centre of the area. Workers and searches without GPS use this point for distance. */
  @Column({ type: 'geography', spatialFeatureType: 'Point', srid: 4326, nullable: true })
  location: GeoPoint | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;
}
