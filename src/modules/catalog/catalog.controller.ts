import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public, Roles } from '../../common/auth/decorators';
import { OPS_OR_SUPER } from '../../common/auth/role.enum';
import { CatalogService } from './catalog.service';
import { AddSynonymDto, CreateCategoryDto, CreateSkillDto, SuggestQueryDto, UpdateCategoryDto } from './dto/catalog.dto';

@ApiTags('Catalog')
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /** Category tiles with their skills, both languages. */
  @Public()
  @Get('categories')
  categories() {
    return this.catalog.listCategoriesWithSkills();
  }

  /** Search-box suggestions: "nal" → नल / Plumber. */
  @Public()
  @Get('skills/suggest')
  suggest(@Query() q: SuggestQueryDto) {
    return this.catalog.suggest(q.q);
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Post('admin/categories')
  createCategory(@Body() dto: CreateCategoryDto) {
    return this.catalog.createCategory(dto);
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Patch('admin/categories/:id')
  updateCategory(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCategoryDto) {
    return this.catalog.updateCategory(id, dto);
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Post('admin/skills')
  createSkill(@Body() dto: CreateSkillDto) {
    return this.catalog.createSkill(dto);
  }

  @ApiBearerAuth()
  @Roles(...OPS_OR_SUPER)
  @Post('admin/skills/:id/synonyms')
  addSynonym(@Param('id', ParseIntPipe) id: number, @Body() dto: AddSynonymDto) {
    return this.catalog.addSynonym(id, dto);
  }
}
