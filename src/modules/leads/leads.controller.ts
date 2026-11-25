import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { OPS_OR_SUPER, Role } from '../../common/auth/role.enum';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { AdminLeadsQueryDto, ConfirmDto, OutcomeDto, RevealDto, WorkerLeadsQueryDto } from './dto/leads.dto';
import { LeadsService } from './leads.service';

@ApiTags('Leads (contacts)')
@ApiBearerAuth()
@Controller()
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  /** Customer taps "Show number". Returns the phone and creates (or reuses) a lead. */
  @Roles(Role.Customer)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('workers/:workerId/reveal')
  @HttpCode(200)
  reveal(@CurrentUser() user: AuthUser, @Param('workerId', ParseUUIDPipe) workerId: string, @Body() dto: RevealDto) {
    return this.leads.reveal(user.id, workerId, dto.skillId, dto.areaId);
  }

  @Roles(Role.Customer)
  @Get('leads/mine')
  mine(@CurrentUser() user: AuthUser, @Query() page: PaginationQueryDto) {
    return this.leads.customerLeads(user.id, page.limit, page.offset);
  }

  /** "Did you hire?" — Yes / No / Couldn't reach. */
  @Roles(Role.Customer)
  @Post('leads/:id/outcome')
  @HttpCode(200)
  outcome(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OutcomeDto) {
    return this.leads.setOutcome(user.id, id, dto.outcome);
  }

  @Roles(Role.Worker)
  @Get('workers/me/leads')
  workerLeads(@CurrentUser() user: AuthUser, @Query() q: WorkerLeadsQueryDto) {
    return this.leads.workerLeads(user.id, q.status, q.limit, q.offset);
  }

  /** Worker answers "Did you do this job?". */
  @Roles(Role.Worker)
  @Post('leads/:id/confirm')
  @HttpCode(200)
  confirm(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConfirmDto) {
    return this.leads.confirm(user.id, id, dto.didJob);
  }

  @Roles(...OPS_OR_SUPER)
  @Get('admin/leads')
  explore(@Query() q: AdminLeadsQueryDto) {
    return this.leads.adminExplore(q);
  }
}
