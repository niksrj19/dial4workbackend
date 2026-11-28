import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNumber, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);

class NamesDto {
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  nameEn: string;

  @Transform(trim)
  @IsString()
  @Length(2, 80)
  nameHi: string;
}

class OptionalNamesDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  nameEn?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  nameHi?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

// ------------------------------------------------------------------ countries
export class CreateCountryDto extends NamesDto {
  /** ISO 3166 alpha-2 (IN) or alpha-3 (IND). */
  @Transform(upper)
  @Matches(/^[A-Z]{2,3}$/)
  code: string;
}

export class UpdateCountryDto extends OptionalNamesDto {}

// ------------------------------------------------------------------ states
export class CreateStateDto extends NamesDto {
  @IsInt()
  countryId: number;

  /** Short code inside the country, e.g. RJ. */
  @Transform(upper)
  @Matches(/^[A-Z0-9]{2,8}$/)
  code: string;
}

export class UpdateStateDto extends OptionalNamesDto {}

export class StatesQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  countryId?: number;
}

// ------------------------------------------------------------------ cities
export class CreateCityDto extends NamesDto {
  @IsInt()
  stateId: number;
}

export class UpdateCityDto extends OptionalNamesDto {}

// ------------------------------------------------------------------ areas
export class CreateAreaDto {
  @IsInt()
  cityId: number;

  @Transform(trim)
  @IsString()
  @Length(2, 120)
  nameEn: string;

  @Transform(trim)
  @IsString()
  @Length(2, 120)
  nameHi: string;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;
}

export class UpdateAreaDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  nameEn?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  nameHi?: string;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
