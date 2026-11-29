import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { adminActor as actor } from '../../common/auth/admin-actor';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Public, Roles } from '../../common/auth/decorators';
import { OPS_OR_SUPER } from '../../common/auth/role.enum';
import { CatalogService } from './catalog.service';
import { AddSynonymDto, CreateCategoryDto, CreateSkillDto, SuggestQueryDto, TopSkillsQueryDto, UpdateCategoryDto, UpdateSkillDto } from './dto/catalog.dto';

@ApiTags('Catalog')
@Public()
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /** Category tiles with their skills, both languages. Active only. */
  @Get('categories')
  categories() {
    return this.catalog.listCategoriesWithSkills();
  }

  /** Home page: the 10 most wanted kinds of work in a city (cached 24 h per city). */
  @Get('categories/top')
  top(@Query() q: TopSkillsQueryDto) {
    return this.catalog.topSkills(q.cityId);
  }

  /** Search-box suggestions: "nal" → नल / Plumber. */
  @Get('skills/suggest')
  suggest(@Query() q: SuggestQueryDto) {
    return this.catalog.suggest(q.q);
  }
}

/** Admin portal: categories, skills and their search words. Ops admin / super admin only. */
@ApiTags('Admin · Catalog')
@ApiBearerAuth()
@Roles(...OPS_OR_SUPER)
@Controller('admin')
export class AdminCatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /** Every category (including switched-off ones) with every skill and synonym. */
  @Get('categories')
  categories() {
    return this.catalog.adminCategories();
  }

  @Post('categories')
  createCategory(@Body() dto: CreateCategoryDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.catalog.createCategory(dto, actor(me, req));
  }

  @Patch('categories/:id')
  updateCategory(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCategoryDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.catalog.updateCategory(id, dto, actor(me, req));
  }

  @Post('skills')
  createSkill(@Body() dto: CreateSkillDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.catalog.createSkill(dto, actor(me, req));
  }

  @Patch('skills/:id')
  updateSkill(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSkillDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.catalog.updateSkill(id, dto, actor(me, req));
  }

  @Post('skills/:id/synonyms')
  addSynonym(@Param('id', ParseIntPipe) id: number, @Body() dto: AddSynonymDto, @CurrentUser() me: AuthUser, @Req() req: Request) {
    return this.catalog.addSynonym(id, dto, actor(me, req));
  }
}
