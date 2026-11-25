import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsUUID } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { LeadOutcome } from '../entities/contact-lead.entity';

export class RevealDto {
  /** Which skill the customer searched for (must be one of the worker's skills). */
  @IsInt()
  skillId: number;

  /** Area the customer chose on the location screen (analytics + demand map). */
  @IsOptional()
  @IsInt()
  areaId?: number;
}

export class OutcomeDto {
  @IsIn(['hired', 'not_hired', 'not_reached'])
  outcome: LeadOutcome;
}

export class ConfirmDto {
  /** "Did you do this job?" */
  @IsBoolean()
  didJob: boolean;
}

export class WorkerLeadsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['all', 'pending', 'done'])
  status: 'all' | 'pending' | 'done' = 'all';
}

export class AdminLeadsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsUUID()
  workerId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  cityId?: number;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
