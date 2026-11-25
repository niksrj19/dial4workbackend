import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { Category, Skill, SkillSynonym } from './entities/catalog.entities';

@Module({
  imports: [TypeOrmModule.forFeature([Category, Skill, SkillSynonym])],
  controllers: [CatalogController],
  providers: [CatalogService],
  exports: [CatalogService],
})
export class CatalogModule {}
