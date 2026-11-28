import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CLIENT_EVENTS, ClientEventName } from '../analytics.events';

export class ClientEventDto {
  @IsIn(CLIENT_EVENTS)
  name: ClientEventName;

  @IsOptional()
  @IsDateString()
  occurredAt?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  cityId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  areaId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  skillId?: number;

  @IsOptional()
  @IsUUID()
  workerId?: string;

  @IsOptional()
  @IsObject()
  props?: Record<string, unknown>;
}

/** The app batches events and sends them every few seconds (or on page hide). */
export class TrackEventsDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ClientEventDto)
  events: ClientEventDto[];

  @IsOptional()
  @IsString()
  @MaxLength(128)
  anonId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  sessionId?: string;

  @IsOptional()
  @IsIn(['hi', 'en'])
  lang?: 'hi' | 'en';
}

export class DateRangeQueryDto {
  /** YYYY-MM-DD (IST). Defaults to 30 days ago. */
  @IsOptional()
  @IsDateString()
  from?: string;

  /** YYYY-MM-DD (IST), inclusive. Defaults to today. */
  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  cityId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  skillId?: number;
}

export class DashboardQueryDto extends DateRangeQueryDto {
  /** true = skip the 5-minute cache and run the queries now. */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  fresh?: boolean;
}

export class SearchTermsQueryDto extends DateRangeQueryDto {
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  zeroOnly?: boolean;
}

export class TopWorkersQueryDto extends DateRangeQueryDto {
  /** What "top" means. Default: reveals (customers who took the number = calls). */
  @IsOptional()
  @IsIn(['reveals', 'profileViews', 'hires', 'impressions'])
  sort?: 'reveals' | 'profileViews' | 'hires' | 'impressions';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class RollupDto {
  /** Day to (re)compute, YYYY-MM-DD in IST. Defaults to today. */
  @IsOptional()
  @IsDateString()
  date?: string;
}
