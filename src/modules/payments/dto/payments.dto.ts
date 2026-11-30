import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class CreateOrderDto {
  @IsInt()
  planId: number;
}

/** Exactly what Razorpay Checkout hands back on success. */
export class VerifyPaymentDto {
  @Matches(/^order_[A-Za-z0-9]{6,40}$/)
  razorpay_order_id: string;

  @Matches(/^pay_[A-Za-z0-9]{6,40}$/)
  razorpay_payment_id: string;

  @Matches(/^[0-9a-f]{64}$/i)
  razorpay_signature: string;
}

export class RefundDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(5, 300)
  reason: string;
}

export const PAYMENT_STATUSES = ['created', 'paid', 'failed', 'expired', 'review', 'refund_pending', 'refunded'] as const;

export class AdminPaymentsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: PAYMENT_STATUSES })
  @IsOptional()
  @IsIn(PAYMENT_STATUSES)
  status?: (typeof PAYMENT_STATUSES)[number];

  /** Worker name, phone or email; or a Razorpay order / payment id. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 80)
  q?: string;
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

  /** Price in paise (₹25 = 2500). Razorpay's minimum is 100 paise. */
  @IsInt()
  @Min(100)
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

export class UpdatePlanDto {
  @IsOptional()
  @IsString()
  @Length(2, 80)
  nameEn?: string;

  @IsOptional()
  @IsString()
  @Length(2, 80)
  nameHi?: string;

  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(10_000_000)
  pricePaise?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(366)
  durationDays?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
