import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthUser } from '../../common/auth/auth-user';
import { Role } from '../../common/auth/role.enum';
import { AppError } from '../../common/errors/app-error';
import { DomainEvents, SettingChanged } from '../../common/events/domain-events';
import { AuditService } from '../audit/audit.service';
import { AppSetting } from './entities/app-setting.entity';
import { isSettingKey, SETTING_DEFAULTS, SETTINGS, SettingKey, SettingValues } from './settings.registry';

const CACHE_TTL_MS = 15_000;

/**
 * Typed access to app_settings with a short in-memory cache. With several API instances a
 * change is visible everywhere within CACHE_TTL_MS.
 */
@Injectable()
export class SettingsService {
  private cache: { values: SettingValues; at: number } | null = null;

  constructor(
    @InjectRepository(AppSetting) private readonly settings: Repository<AppSetting>,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  async all(): Promise<SettingValues> {
    if (this.cache && Date.now() - this.cache.at < CACHE_TTL_MS) return this.cache.values;
    const rows = await this.settings.find();
    const values = { ...SETTING_DEFAULTS } as Record<string, unknown>;
    for (const row of rows) if (isSettingKey(row.key)) values[row.key] = row.value;
    this.cache = { values: values as unknown as SettingValues, at: Date.now() };
    return this.cache.values;
  }

  async get<K extends SettingKey>(key: K): Promise<SettingValues[K]> {
    return (await this.all())[key];
  }

  async publicConfig() {
    const values = await this.all();
    const out: Record<string, unknown> = {};
    for (const [key, def] of Object.entries(SETTINGS)) if (def.public) out[key] = values[key as SettingKey];
    return { ...out, languages: ['hi', 'en'] };
  }

  /** Who may change what — checked before anything else. */
  assertCanChange(key: string, actor: AuthUser): asserts key is SettingKey {
    if (!isSettingKey(key)) throw new AppError('SETTING_UNKNOWN', HttpStatus.NOT_FOUND);
    if (SETTINGS[key].superAdminOnly && !actor.roles.includes(Role.SuperAdmin)) throw AppError.forbidden({ setting: key });
  }

  async set(key: string, value: unknown, actor: AuthUser, ip?: string): Promise<SettingValues> {
    this.assertCanChange(key, actor);
    const def = SETTINGS[key];
    if (!def.validate(value)) throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, { setting: key });

    const before = await this.get(key);
    await this.settings.upsert({ key, value: value as object, updatedBy: actor.id }, ['key']);
    this.cache = null;
    await this.audit.record({ adminId: actor.id, action: 'setting.update', targetType: 'setting', targetId: key, meta: { before, after: value }, ip });
    // e.g. payments switched on, or the free-lead allowance changed → who is visible may change.
    if (before !== value) await this.events.emitAsync(DomainEvents.SettingChanged, { key } satisfies SettingChanged);
    return this.all();
  }

  /** Test helper and admin tooling: drop the cache so the next read hits the DB. */
  invalidate() {
    this.cache = null;
  }
}
