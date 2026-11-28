import { HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AppError } from '../../common/errors/app-error';
import { CacheService } from '../../common/cache/cache.service';
import { AuditService } from '../audit/audit.service';
import { cacheKey, PublicDataService } from '../public-data/public-data.service';
import type { AdminActor } from '../../common/auth/admin-actor';
import { AddSynonymDto, CreateCategoryDto, CreateSkillDto, UpdateCategoryDto, UpdateSkillDto } from './dto/catalog.dto';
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
    private readonly audit: AuditService,
    private readonly cache: CacheService,
    private readonly publicData: PublicDataService,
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
    // Categories are cached (cleared on every admin change); skills come from the in-memory index.
    const cats = await this.cache.wrap(cacheKey('catalog', 'categories'), 6 * 60 * 60_000, () =>
      this.categories.find({ where: { isActive: true }, order: { sortOrder: 'ASC', id: 'ASC' } }),
    );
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

  /** Admin portal: every category (active or not) with every skill and its search words. */
  async adminCategories() {
    const [cats, skills, synonyms] = await Promise.all([
      this.categories.find({ order: { sortOrder: 'ASC', id: 'ASC' } }),
      this.skills.find({ order: { nameEn: 'ASC' } }),
      this.synonyms.find({ order: { term: 'ASC' } }),
    ]);
    return cats.map((c) => ({
      ...c,
      skills: skills
        .filter((s) => s.categoryId === c.id)
        .map((s) => ({ ...s, synonyms: synonyms.filter((x) => x.skillId === s.id).map((x) => x.term) })),
    }));
  }

  async createCategory(dto: CreateCategoryDto, by: AdminActor) {
    const row = await this.categories.save(this.categories.create(dto)).catch((e) => AppError.fromUniqueViolation(e, { field: 'slug' }));
    await this.log(by, 'category.create', row.id, dto);
    return row;
  }

  async updateCategory(id: number, dto: UpdateCategoryDto, by: AdminActor) {
    const cat = await this.categories.findOne({ where: { id } });
    if (!cat) throw AppError.notFound({ entity: 'category' });
    Object.assign(cat, dto);
    const saved = await this.categories.save(cat);
    await this.log(by, 'category.update', id, dto);
    return saved;
  }

  async createSkill(dto: CreateSkillDto, by: AdminActor) {
    if (!(await this.categories.exist({ where: { id: dto.categoryId } }))) throw AppError.notFound({ entity: 'category' });
    const skill = await this.skills.save(this.skills.create(dto)).catch((e) => AppError.fromUniqueViolation(e, { field: 'slug' }));
    await this.reload();
    await this.log(by, 'skill.create', skill.id, dto);
    return skill;
  }

  /** Rename, move to another category, or switch off. Workers keep the skill; search stops showing it. */
  async updateSkill(id: number, dto: UpdateSkillDto, by: AdminActor) {
    const skill = await this.skills.findOne({ where: { id } });
    if (!skill) throw AppError.notFound({ entity: 'skill' });
    if (dto.categoryId !== undefined && !(await this.categories.exist({ where: { id: dto.categoryId } }))) {
      throw AppError.notFound({ entity: 'category' });
    }
    Object.assign(skill, dto);
    const saved = await this.skills.save(skill);
    await this.reload();
    await this.log(by, 'skill.update', id, dto);
    return saved;
  }

  async addSynonym(skillId: number, dto: AddSynonymDto, by: AdminActor) {
    if (!(await this.skills.exist({ where: { id: skillId } }))) throw AppError.notFound({ entity: 'skill' });
    await this.synonyms
      .createQueryBuilder()
      .insert()
      .values({ skillId, term: dto.term.toLowerCase().trim() })
      .orIgnore()
      .execute();
    await this.reload();
    await this.log(by, 'skill.synonym', skillId, dto);
    return this.synonyms.find({ where: { skillId } });
  }

  /** Audit + tell caches (this API's and the frontend's) that the catalog changed. */
  private async log(by: AdminActor, action: string, id: number, meta: object) {
    await this.publicData.changed('catalog');
    return this.audit.record({ adminId: by.adminId, action, targetType: action.split('.')[0], targetId: String(id), meta: { ...meta }, ip: by.ip });
  }

  skillsByIds(ids: number[]) {
    return ids.length ? this.skills.find({ where: { id: In(ids) } }) : Promise.resolve([]);
  }
}
