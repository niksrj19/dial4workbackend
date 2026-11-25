import { Body, Controller, Get, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/auth/decorators';
import { ChooseRoleDto, UpdateMeDto } from './dto/users.dto';
import { UsersService } from './users.service';

@ApiTags('Me')
@ApiBearerAuth()
@Controller('me')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  async me(@CurrentUser() user: AuthUser) {
    return this.users.toMe(await this.users.getById(user.id));
  }

  @Patch()
  async update(@CurrentUser() user: AuthUser, @Body() dto: UpdateMeDto) {
    return this.users.toMe(await this.users.updateMe(user.id, dto));
  }

  /** Pick "customer" or "worker" after the first login. Call /auth/refresh afterwards to get a token with the new role. */
  @Post('roles')
  async chooseRole(@CurrentUser() user: AuthUser, @Body() dto: ChooseRoleDto) {
    return this.users.toMe(await this.users.addSelfServiceRole(user.id, dto.role));
  }
}
