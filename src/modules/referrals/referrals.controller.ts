import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { ANALYTICS_READERS, OPS_OR_SUPER, Role } from '../../common/auth/role.enum';
import { istToday } from '../analytics/analytics.service';
import { ApplyReferralDto, CreateReferralCodeDto, ReferralReportQueryDto } from './dto/referrals.dto';
import { ReferralCodeType } from './entities/referral.entities';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { ReferralsService } from './referrals.service';

class ListCodesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['worker', 'campaign', 'agent'])
  type?: ReferralCodeType;
}

class SetActiveDto {
  @IsBoolean()
  isActive: boolean;
}

@ApiTags('Referrals')
@ApiBearerAuth()
@Controller()
export class ReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  /** The worker's own invite code, share link/text and how many joined with it. */
  @Roles(Role.Worker)
  @Get('workers/me/referral')
  mine(@CurrentUser() user: AuthUser) {
    return this.referrals.myReferral(user.id);
  }

  /** At sign-up: { code } from a share link / typed, or { channel } ("how did you hear about us"). */
  @Post('me/referral')
  apply(@CurrentUser() user: AuthUser, @Body() dto: ApplyReferralDto) {
    return this.referrals.apply(user.id, dto);
  }

  @Roles(...OPS_OR_SUPER)
  @Post('admin/referral-codes')
  create(@Body() dto: CreateReferralCodeDto, @CurrentUser() user: AuthUser) {
    return this.referrals.createCode(dto, user.id);
  }

  @Roles(...ANALYTICS_READERS)
  @Get('admin/referral-codes')
  list(@Query() q: ListCodesQueryDto) {
    return this.referrals.listCodes({ type: q.type, limit: q.limit, offset: q.offset });
  }

  @Roles(...OPS_OR_SUPER)
  @Patch('admin/referral-codes/:id')
  setActive(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetActiveDto, @CurrentUser() user: AuthUser) {
    return this.referrals.setCodeActive(id, dto.isActive, user.id);
  }

  /** Acquisition analytics: signups and listed workers by channel, code type and top referrers. */
  @Roles(...ANALYTICS_READERS)
  @Get('admin/analytics/referrals')
  report(@Query() q: ReferralReportQueryDto) {
    return this.referrals.report(q.from ?? '2000-01-01', q.to ?? istToday());
  }
}
