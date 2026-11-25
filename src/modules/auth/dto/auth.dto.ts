import { IsNotEmpty, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class SendOtpDto {
  /** 10-digit Indian mobile, with or without +91 */
  @IsString()
  @MaxLength(20)
  phone: string;

  /** Cloudflare Turnstile token from the app (skipped when not configured). */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  turnstileToken?: string;
}

export class VerifyOtpDto {
  @IsString()
  @MaxLength(20)
  phone: string;

  @Matches(/^\d{6}$/)
  code: string;

  /** Stable per-install id from the app, used for fraud signals. */
  @IsOptional()
  @IsString()
  @Length(8, 128)
  deviceId?: string;
}

export class GoogleLoginDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  idToken: string;

  @IsOptional()
  @IsString()
  @Length(8, 128)
  deviceId?: string;
}

export class RefreshDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  refreshToken: string;
}

export class LinkPhoneVerifyDto {
  @IsString()
  @MaxLength(20)
  phone: string;

  @Matches(/^\d{6}$/)
  code: string;
}
