import { Body, Controller, Get, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public, Roles } from '../../common/auth/decorators';
import { OPS_OR_SUPER } from '../../common/auth/role.enum';
import { CreateAreaDto, CreateCityDto, CreateStateDto } from './dto/locations.dto';
import { LocationsService } from './locations.service';

@ApiTags('Locations')
@Controller()
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Public()
  @Get('locations/states')
  states() {
    return this.locations.listStates();
  }

  @Public()
  @Get('locations/states/:stateId/cities')
  cities(@Param('stateId', ParseIntPipe) stateId: number) {
    return this.locations.listCities(stateId);
  }

  @Public()
  @Get('locations/cities/:cityId/areas')
  areas(@Param('cityId', ParseIntPipe) cityId: number) {
    return this.locations.listAreas(cityId);
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Post('admin/locations/states')
  createState(@Body() dto: CreateStateDto) {
    return this.locations.createState(dto);
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Post('admin/locations/cities')
  createCity(@Body() dto: CreateCityDto) {
    return this.locations.createCity(dto);
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Post('admin/locations/areas')
  createArea(@Body() dto: CreateAreaDto) {
    return this.locations.createArea(dto);
  }
}
