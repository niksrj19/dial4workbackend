import { IsBoolean, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

export class CreateOrderDto {
  @IsInt()
  planId: number;
}

export class CreatePlanDto {
  @Matches(/^[a-z0-9_-]{2,32}$/)
  code: string;

  @IsString()
  @Length(2, 80)
  nameEn: string;

  @IsString()
  @Length(2, 80)
  nameHi: string;

  /** Price in paise (₹199 = 19900). */
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  pricePaise: number;

  @IsInt()
  @Min(1)
  @Max(366)
  durationDays: number;

  /** Omit for unlimited leads. */
  @IsOptional()
  @IsInt()
  @Min(1)
  leadCredits?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
