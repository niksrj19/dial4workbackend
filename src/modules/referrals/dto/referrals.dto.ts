import { IsIn, IsOptional, IsString, Length, Matches, MaxLength, ValidateIf } from 'class-validator';
import { DateRangeQueryDto } from '../../analytics/dto/analytics.dto';
import { AcquisitionChannel } from '../entities/referral.entities';

export const CHANNELS: AcquisitionChannel[] = ['friend', 'whatsapp', 'poster', 'field_agent', 'social', 'partner', 'other'];

/** Either a code (typed or from a share link) or, without a code, how they heard about us. */
export class ApplyReferralDto {
  @IsOptional()
  @IsString()
  @Length(3, 32)
  code?: string;

  @ValidateIf((o) => !o.code)
  @IsIn(CHANNELS)
  channel?: AcquisitionChannel;
}

export class CreateReferralCodeDto {
  /** e.g. AJMER-POSTER-1 — letters, digits and dashes. */
  @Matches(/^[A-Za-z0-9-]{3,32}$/)
  code: string;

  @IsIn(['campaign', 'agent'])
  type: 'campaign' | 'agent';

  @IsIn(CHANNELS)
  channel: AcquisitionChannel;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;
}

export class ReferralReportQueryDto extends DateRangeQueryDto {}
