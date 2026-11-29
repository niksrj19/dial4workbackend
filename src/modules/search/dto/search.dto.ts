import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Length, Max, Min, ValidateIf } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class SearchWorkersQueryDto extends PaginationQueryDto {
  /** From a category tile or suggestion. Either skillId or q is required. */
  @ValidateIf((o) => o.q === undefined)
  @Type(() => Number)
  @IsInt()
  skillId?: number;

  /** Free text typed in the search box (Hindi / English / Hinglish). */
  @IsOptional()
  @IsString()
  @Length(1, 60)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  stateId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  cityId?: number;

  /** Omit for "All areas" of the city. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  areaId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(5)
  minRating?: number;

  @IsOptional()
  @IsIn(['rating', 'distance'])
  sort: 'rating' | 'distance' = 'rating';

  /** Narrow the results to workers whose name contains this text (the search-results filter box). */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 60)
  name?: string;
}
