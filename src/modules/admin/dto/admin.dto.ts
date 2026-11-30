import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { Role, STAFF_ROLES } from '../../../common/auth/role.enum';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class AdminUsersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(Object.values(Role))
  role?: Role;

  @IsOptional()
  @IsString()
  @Length(2, 60)
  q?: string;
}

export class SetStatusDto {
  @IsIn(['active', 'suspended'])
  status: 'active' | 'suspended';

  @IsOptional()
  @IsString()
  @Length(3, 300)
  reason?: string;
}

export class SetStaffRolesDto {
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(STAFF_ROLES, { each: true })
  roles: Role[];
}

export class SetWorkerAreaDto {
  @IsInt()
  areaId: number;
}

export class AuditQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  adminId?: string;
}

export class DeleteUserDto {
  @IsString()
  @Length(5, 300)
  reason!: string;
}
