import { HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AppError } from '../../common/errors/app-error';
import { AddSynonymDto, CreateCategoryDto, CreateSkillDto, UpdateCategoryDto } from './dto/catalog.dto';
import { Category, Skill, SkillSynonym } from './entities/catalog.entities';
import { SkillMatcher } from './skill-matcher';

/** How often the in-memory copy is refreshed from the database. */
export const CATALOG_REFRESH_MS = 60_000;

/**
 * Categories, skills and synonyms (Hindi + English). Small, so kept warm in memory.
 *
 * The memory copy is refreshed:
 *  - on start,
 *  - right after any admin change made through this instance,
 *  - every 60 s, which picks up a seed run after start, direct DB edits and changes made
 *    through other API instances,
 *  - straight away if it is empty (e.g. the API started before the database was seeded).
 */
@Injectable()
export class CatalogService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CatalogService.name);
  private readonly matcher = new SkillMatcher();
  private skillsById = new Map<number, Skill>();
  private timer?: NodeJS.Timeout;
  private reloading?: Promise<void>;

  constructor(
    @InjectRepository(Category) private readonly categories: Repository<Category>,
    @InjectRepository(Skill) private readonly skills: Repository<Skill>,
    @InjectRepository(SkillSynonym) private readonly synonyms: Repository<SkillSynonym>,
  ) {}

  async onModuleInit() {
    await this.reload();
    if (this.skillsById.size === 0) this.logger.warn('No skills in the database yet. Run the seed (npm run seed / seed:prod).');
    this.timer = setInterval(() => this.reload().catch((e) => this.logger.error(`Catalog refresh failed: ${e}`)), CATALOG_REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Reload now if memory is empty; parallel callers share one reload. */
  private async ensureLoaded() {
    if (this.skillsById.size > 0) return;
    this.reloading ??= this.reload().finally(() => (this.reloading = undefined));
    await this.reloading;
  }

  /** Rebuilds the in-memory index. Called on start and after every admin change. */
  async reload() {
    const [skills, synonyms] = await Promise.all([this.skills.find({ where: { isActive: true } }), this.synonyms.find()]);
    this.skillsById = new Map(skills.map((s) => [s.id, s]));
    this.matcher.load(
      skills.map((s) => ({
        id: s.id,
        nameEn: s.nameEn,
        nameHi: s.nameHi,
        terms: synonyms.filter((x) => x.skillId === s.id).map((x) => x.term),
      })),
    );
  }

  async listCategoriesWithSkills() {
    await this.ensureLoaded();
    const cats = await this.categories.find({ where: { isActive: true }, order: { sortOrder: 'ASC', id: 'ASC' } });
    const skills = [...this.skillsById.values()];
    return cats.map((c) => ({ ...c, skills: skills.filter((s) => s.categoryId === c.id) }));
  }

  suggest(q: string) {
    return this.matcher.match(q).map((m) => {
      const s = this.skillsById.get(m.skillId)!;
      return { skillId: s.id, nameEn: s.nameEn, nameHi: s.nameHi, categoryId: s.categoryId, matched: m.matched };
    });
  }

  getSkill(id: number): Skill | undefined {
    return this.skillsById.get(id);
  }

  /** Throws UNKNOWN_SKILL if any id is not an active skill. */
  assertSkillsExist(ids: number[]): Skill[] {
    const found = ids.map((id) => this.skillsById.get(id));
    if (found.some((s) => !s)) throw new AppError('UNKNOWN_SKILL', HttpStatus.BAD_REQUEST);
    return found as Skill[];
  }

  async createCategory(dto: CreateCategoryDto) {
    return this.categories.save(this.categories.create(dto));
  }

  async updateCategory(id: number, dto: UpdateCategoryDto) {
    const cat = await this.categories.findOne({ where: { id } });
    if (!cat) throw AppError.notFound({ entity: 'category' });
    Object.assign(cat, dto);
    return this.categories.save(cat);
  }

  async createSkill(dto: CreateSkillDto) {
    if (!(await this.categories.exist({ where: { id: dto.categoryId } }))) throw AppError.notFound({ entity: 'category' });
    const skill = await this.skills.save(this.skills.create(dto));
    await this.reload();
    return skill;
  }

  async addSynonym(skillId: number, dto: AddSynonymDto) {
    if (!(await this.skills.exist({ where: { id: skillId } }))) throw AppError.notFound({ entity: 'skill' });
    await this.synonyms
      .createQueryBuilder()
      .insert()
      .values({ skillId, term: dto.term.toLowerCase().trim() })
      .orIgnore()
      .execute();
    await this.reload();
    return this.synonyms.find({ where: { skillId } });
  }

  skillsByIds(ids: number[]) {
    return ids.length ? this.skills.find({ where: { id: In(ids) } }) : Promise.resolve([]);
  }
}
