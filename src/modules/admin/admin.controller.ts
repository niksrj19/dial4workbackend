import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { ANY_STAFF, OPS_OR_SUPER, Role } from '../../common/auth/role.enum';
import { AdminService } from './admin.service';
import { AdminUsersQueryDto, AuditQueryDto, SetStaffRolesDto, DeleteUserDto, SetStatusDto, SetWorkerAreaDto } from './dto/admin.dto';

@ApiTags('Admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Roles(...ANY_STAFF)
  @Get('users')
  users(@Query() q: AdminUsersQueryDto) {
    return this.admin.listUsers(q);
  }

  /** Opening a person's full record is itself audit-logged. */
  @Roles(...OPS_OR_SUPER)
  @Get('users/:id')
  user(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.admin.userDetail(id, me.id, req.ip);
  }

  @Roles(...OPS_OR_SUPER)
  @Patch('users/:id/status')
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetStatusDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.admin.setStatus(id, dto.status, me.id, dto.reason, req.ip);
  }

  /** Permanently remove a user and their data (super admin). Users with payments can only be disabled. */
  @Roles(Role.SuperAdmin)
  @HttpCode(200)
  @Post('users/:id/delete')
  deleteUser(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DeleteUserDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.admin.deleteUser(id, me.id, dto.reason, req.ip);
  }

  @Roles(Role.SuperAdmin)
  @Put('users/:id/roles')
  setRoles(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetStaffRolesDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.admin.setStaffRoles(id, dto.roles, me.id, req.ip);
  }

  /** Correct a worker's area if they picked the wrong one. */
  @Roles(...OPS_OR_SUPER)
  @Patch('workers/:id/area')
  setWorkerArea(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetWorkerAreaDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.admin.setWorkerArea(id, dto.areaId, me.id, req.ip);
  }

  @Roles(...OPS_OR_SUPER)
  @Get('fraud-signals')
  fraud() {
    return this.admin.fraudSignals();
  }

  @Roles(Role.SuperAdmin)
  @Get('audit-log')
  audit(@Query() q: AuditQueryDto) {
    return this.admin.auditLog(q.limit, q.offset, q.adminId);
  }
}
