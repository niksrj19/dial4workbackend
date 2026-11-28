import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { adminActor as actor } from '../../common/auth/admin-actor';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Public, Roles } from '../../common/auth/decorators';
import { OPS_OR_SUPER } from '../../common/auth/role.enum';
import {
  CreateAreaDto,
  CreateCityDto,
  CreateCountryDto,
  CreateStateDto,
  StatesQueryDto,
  UpdateAreaDto,
  UpdateCityDto,
  UpdateCountryDto,
  UpdateStateDto,
} from './dto/locations.dto';
import { LocationsService } from './locations.service';

/** Pickers used by the app. Active rows only. */
@ApiTags('Locations')
@Public()
@Controller('locations')
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get('countries')
  countries() {
    return this.locations.listCountries();
  }

  @Get('states')
  states(@Query() q: StatesQueryDto) {
    return this.locations.listStates(q.countryId);
  }

  @Get('states/:stateId/cities')
  cities(@Param('stateId', ParseIntPipe) stateId: number) {
    return this.locations.listCities(stateId);
  }

  @Get('cities/:cityId/areas')
  areas(@Param('cityId', ParseIntPipe) cityId: number) {
    return this.locations.listAreas(cityId);
  }
}

/** Admin portal: manage countries, states, cities and areas. Ops admin / super admin only. */
@ApiTags('Admin · Locations')
@ApiBearerAuth()
@Roles(...OPS_OR_SUPER)
@Controller('admin/locations')
export class AdminLocationsController {
  constructor(private readonly locations: LocationsService) {}

  // countries
  @Get('countries')
  countries() {
    return this.locations.adminCountries();
  }

  @Post('countries')
  createCountry(@Body() dto: CreateCountryDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.locations.createCountry(dto, actor(me, req));
  }

  @Patch('countries/:id')
  updateCountry(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCountryDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.locations.updateCountry(id, dto, actor(me, req));
  }

  // states
  @Get('states')
  states(@Query() q: StatesQueryDto) {
    return this.locations.adminStates(q.countryId);
  }

  @Post('states')
  createState(@Body() dto: CreateStateDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.locations.createState(dto, actor(me, req));
  }

  @Patch('states/:id')
  updateState(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateStateDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.locations.updateState(id, dto, actor(me, req));
  }

  // cities
  @Get('states/:stateId/cities')
  cities(@Param('stateId', ParseIntPipe) stateId: number) {
    return this.locations.adminCities(stateId);
  }

  @Post('cities')
  createCity(@Body() dto: CreateCityDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.locations.createCity(dto, actor(me, req));
  }

  @Patch('cities/:id')
  updateCity(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCityDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.locations.updateCity(id, dto, actor(me, req));
  }

  // areas
  @Get('cities/:cityId/areas')
  areas(@Param('cityId', ParseIntPipe) cityId: number) {
    return this.locations.adminAreas(cityId);
  }

  @Post('areas')
  createArea(@Body() dto: CreateAreaDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.locations.createArea(dto, actor(me, req));
  }

  @Patch('areas/:id')
  updateArea(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateAreaDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.locations.updateArea(id, dto, actor(me, req));
  }
}
