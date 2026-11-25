import { IsDefined, IsIn, IsString, Length } from 'class-validator';

export class UpdateSettingDto {
  /** JSON value; type is checked against the settings registry. */
  @IsDefined()
  value: unknown;
}

export class RazorpayKeysDto {
  @IsString()
  @Length(8, 64)
  keyId: string;

  @IsString()
  @Length(8, 128)
  keySecret: string;

  @IsString()
  @Length(8, 128)
  webhookSecret: string;
}

export class ModeParamDto {
  @IsIn(['test', 'live'])
  mode: 'test' | 'live';
}
