import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export interface GeoPoint {
  type: 'Point';
  coordinates: [number, number]; // [lng, lat]
}

@Entity('states')
export class State {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 8 })
  code: string;

  @Column({ name: 'name_en', type: 'varchar', length: 80 })
  nameEn: string;

  @Column({ name: 'name_hi', type: 'varchar', length: 80 })
  nameHi: string;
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
}
