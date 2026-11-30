import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/auth/decorators';
import { Role } from '../../common/auth/role.enum';
import { AgreementsService } from '../agreements/agreements.service';
import { CatalogService } from '../catalog/catalog.service';
import { LocationsService } from '../locations/locations.service';
import { UsersService } from '../users/users.service';
import { WorkersService } from './workers.service';

/**
 * Everything the Account screen needs in one call, instead of five or six. Always the logged-in
 * user's own data (from the verified token). Lists that are the same for everyone (categories,
 * states, cities) come from the server's in-memory caches, so adding them costs no database time.
 */
@ApiTags('Account')
@ApiBearerAuth()
@Controller('me')
export class AccountController {
  constructor(
    private readonly users: UsersService,
    private readonly agreements: AgreementsService,
    private readonly workers: WorkersService,
    private readonly catalog: CatalogService,
    private readonly locations: LocationsService,
  ) {}

  @Get('account')
  async account(@CurrentUser() user: AuthUser) {
    const isWorker = user.roles.includes(Role.Worker);
    const isCustomer = user.roles.includes(Role.Customer);
    const me = this.users.toMe(await this.users.getById(user.id));
    const [consents, workerProfile, categories, states, cities] = await Promise.all([
      this.agreements.listConsents(user.id),
      isWorker ? this.workers.getMyProfile(user.id) : null,
      isWorker ? this.catalog.listCategoriesWithSkills() : null,
      isCustomer ? this.locations.listStates() : null,
      isCustomer && me.stateId ? this.locations.listCities(me.stateId) : null,
    ]);
    return { me, consents, workerProfile, categories, states, cities };
  }
}
