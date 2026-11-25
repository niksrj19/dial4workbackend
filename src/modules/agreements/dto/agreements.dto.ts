import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { AgreementType, ConsentPurpose } from '../entities/agreement.entities';

export const AGREEMENT_TYPES: AgreementType[] = ['worker_partner', 'privacy'];
export const CONSENT_PURPOSES: ConsentPurpose[] = ['show_phone', 'show_photo', 'analytics', 'marketing_email'];

export class CurrentAgreementQueryDto {
  @IsIn(AGREEMENT_TYPES)
  type: AgreementType;

  @IsIn(['hi', 'en'])
  lang: 'hi' | 'en' = 'hi';
}

export class PublishAgreementDto {
  @IsIn(AGREEMENT_TYPES)
  type: AgreementType;

  /** e.g. "1.0", "1.1" */
  @Matches(/^\d+\.\d+(\.\d+)?$/)
  version: string;

  @IsIn(['hi', 'en'])
  language: 'hi' | 'en';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  summary: string[];

  @IsString()
  @Length(20, 100_000)
  content: string;
}

export class ConsentItemDto {
  @IsIn(CONSENT_PURPOSES)
  purpose: ConsentPurpose;

  @IsBoolean()
  granted: boolean;
}

export class UpdateConsentsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ConsentItemDto)
  consents: ConsentItemDto[];
}
