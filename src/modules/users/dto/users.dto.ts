import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, Length, MaxLength, ValidateIf } from 'class-validator';
import { Role } from '../../../common/auth/role.enum';

export class UpdateMeDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @IsIn(['hi', 'en'])
  preferredLanguage?: 'hi' | 'en';

  /** Where rating requests and new-rating alerts are emailed. Empty string removes it. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @ValidateIf((o: UpdateMeDto) => o.email !== '')
  @IsEmail()
  @MaxLength(254)
  email?: string;
}

export class ChooseRoleDto {
  /** customer = "I need work done", worker = "I do work" */
  @IsIn([Role.Customer, Role.Worker])
  role: Role.Customer | Role.Worker;
}

/** Public, safe-to-return shape of a user. Never includes other people's phone numbers. */
export interface MeView {
  id: string;
  name: string | null;
  phone: string | null;
  phoneVerified: boolean;
  email: string | null;
  photoUrl: string | null;
  roles: Role[];
  preferredLanguage: 'hi' | 'en';
}
