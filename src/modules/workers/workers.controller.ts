import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Public, Roles } from '../../common/auth/decorators';
import { Role } from '../../common/auth/role.enum';
import { AnalyticsService } from '../analytics/analytics.service';
import { SetAvailabilityDto, SetSkillsDto, UpdateWorkerProfileDto } from './dto/workers.dto';
import { WorkersService } from './workers.service';

@ApiTags('Workers')
@Controller('workers')
export class WorkersController {
  constructor(
    private readonly workers: WorkersService,
    private readonly analytics: AnalyticsService,
  ) {}

  // ---- the logged-in worker's own data (always scoped to the token's user id)

  @ApiBearerAuth()
  @Roles(Role.Worker)
  @Get('me/profile')
  myProfile(@CurrentUser() user: AuthUser) {
    return this.workers.getMyProfile(user.id);
  }

  @ApiBearerAuth()
  @Roles(Role.Worker)
  @Put('me/profile')
  updateProfile(@CurrentUser() user: AuthUser, @Body() dto: UpdateWorkerProfileDto) {
    return this.workers.updateProfile(user.id, dto);
  }

  @ApiBearerAuth()
  @Roles(Role.Worker)
  @Put('me/skills')
  setSkills(@CurrentUser() user: AuthUser, @Body() dto: SetSkillsDto) {
    return this.workers.setSkills(user.id, dto.skillIds);
  }

  /** The big "मैं उपलब्ध हूँ" toggle. */
  @ApiBearerAuth()
  @Roles(Role.Worker)
  @Patch('me/availability')
  setAvailability(@CurrentUser() user: AuthUser, @Body() dto: SetAvailabilityDto) {
    return this.workers.setAvailability(user.id, dto.isAvailable);
  }

  /** "This week" numbers on the worker home screen. */
  @ApiBearerAuth()
  @Roles(Role.Worker)
  @Get('me/stats')
  stats(@CurrentUser() user: AuthUser) {
    return this.analytics.workerWeek(user.id);
  }

  // ---- public

  @Public()
  @Get(':id')
  publicProfile(@Param('id', ParseUUIDPipe) id: string) {
    return this.workers.getPublicProfile(id);
  }
}
