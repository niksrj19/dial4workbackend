import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, OptionalAuth } from '../../common/auth/decorators';
import { SearchWorkersQueryDto } from './dto/search.dto';
import { SearchService } from './search.service';

@ApiTags('Search')
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  /** Worker list after choosing a skill + state/city/area. Works without login. */
  @OptionalAuth()
  @Get('workers')
  workers(@Query() q: SearchWorkersQueryDto, @CurrentUser() user?: AuthUser) {
    return this.search.searchWorkers(q, user);
  }
}
