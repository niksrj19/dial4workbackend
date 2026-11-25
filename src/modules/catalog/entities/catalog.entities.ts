import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('categories')
export class Category {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 60 })
  slug: string;

  @Column({ name: 'name_en', type: 'varchar', length: 80 })
  nameEn: string;

  @Column({ name: 'name_hi', type: 'varchar', length: 80 })
  nameHi: string;

  @Column({ type: 'varchar', length: 60, nullable: true })
  icon: string | null;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;
}

@Entity('skills')
export class Skill {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'category_id', type: 'int' })
  categoryId: number;

  @Column({ type: 'varchar', length: 60 })
  slug: string;

  @Column({ name: 'name_en', type: 'varchar', length: 80 })
  nameEn: string;

  @Column({ name: 'name_hi', type: 'varchar', length: 80 })
  nameHi: string;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;
}

/** Extra words people type for a skill: "nal wala", "प्लंबर", "plumbr". */
@Entity('skill_synonyms')
export class SkillSynonym {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'skill_id', type: 'int' })
  skillId: number;

  @Column({ type: 'varchar', length: 80 })
  term: string;
}
