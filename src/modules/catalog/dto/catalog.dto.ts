import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class CreateCategoryDto {
  @Matches(/^[a-z0-9-]{2,60}$/)
  slug: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 80)
  nameEn: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 80)
  nameHi: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  icon?: string;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateCategoryDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 80)
  nameEn?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 80)
  nameHi?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  icon?: string;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateSkillDto {
  @IsInt()
  categoryId: number;

  @Matches(/^[a-z0-9-]{2,60}$/)
  slug: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 80)
  nameEn: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 80)
  nameHi: string;
}

export class UpdateSkillDto {
  @IsOptional()
  @IsInt()
  categoryId?: number;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 80)
  nameEn?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 80)
  nameHi?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class AddSynonymDto {
  @IsString()
  @Length(1, 80)
  term: string;
}

export class SuggestQueryDto {
  @IsString()
  @Length(1, 60)
  q: string;
}

export class TopSkillsQueryDto {
  /** City to rank for; without it, across all cities. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  cityId?: number;
}
