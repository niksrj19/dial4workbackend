import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

/** Tap-to-pick tags shown on the rating screen (labels live in the app, in both languages). */
export const REVIEW_TAGS = ['on_time', 'good_work', 'fair_price', 'polite', 'clean_work', 'late', 'overcharged', 'rude'] as const;

export class CreateReviewDto {
  @IsInt()
  @Min(1)
  @Max(5)
  stars: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsIn(REVIEW_TAGS, { each: true })
  tags?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class ReplyDto {
  @IsString()
  @Length(2, 1000)
  text: string;
}

export class ReportDto {
  @IsString()
  @Length(5, 500)
  reason: string;
}

export class ListReviewsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  verifiedOnly?: boolean;
}

export class ReportsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['open', 'kept', 'hidden'])
  status: 'open' | 'kept' | 'hidden' = 'open';
}

export class ResolveReportDto {
  @IsIn(['keep', 'hide'])
  action: 'keep' | 'hide';
}
