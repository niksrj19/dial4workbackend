import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AdminActor } from '../../common/auth/admin-actor';
import { CacheService } from '../../common/cache/cache.service';
import { AuditService } from '../audit/audit.service';
import { cacheKey, PublicDataService } from '../public-data/public-data.service';
import { AppError } from '../../common/errors/app-error';
import {
  CreateAreaDto,
  CreateCityDto,
  CreateCountryDto,
  CreateStateDto,
  UpdateAreaDto,
  UpdateCityDto,
  UpdateCountryDto,
  UpdateStateDto,
} from './dto/locations.dto';
import { Area, City, Country, GeoPoint, State } from './entities/location.entities';

export interface ResolvedArea {
  area: Area;
  city: City;
  state: State;
}

/** Safety net only: changes clear the cache straight away. */
const PICKER_TTL_MS = 6 * 60 * 60_000;

const point = (lat?: number, lng?: number): GeoPoint | null =>
  lat !== undefined && lng !== undefined ? { type: 'Point', coordinates: [lng, lat] } : null;

/**
 * Countries → states → cities → areas. Public reads return active rows only (the pickers);
 * admin reads return everything. Nothing is ever deleted — an admin switches a row off instead,
 * so workers and old contacts that point at it stay intact.
 */
@Injectable()
export class LocationsService {
  constructor(
    @InjectRepository(Country) private readonly countries: Repository<Country>,
    @InjectRepository(State) private readonly states: Repository<State>,
    @InjectRepository(City) private readonly cities: Repository<City>,
    @InjectRepository(Area) private readonly areas: Repository<Area>,
    private readonly audit: AuditService,
    private readonly cache: CacheService,
    private readonly publicData: PublicDataService,
  ) {}

  // ------------------------------------------------------------------ public (pickers)
  // Cached in the API (they change rarely); every admin change clears them via PublicDataService.
  listCountries() {
    return this.cache.wrap(cacheKey('locations', 'countries'), PICKER_TTL_MS, () =>
      this.countries.find({ where: { isActive: true }, order: { nameEn: 'ASC' } }),
    );
  }

  /** Active states of active countries; optionally one country. */
  listStates(countryId?: number) {
    return this.cache.wrap(cacheKey('locations', 'states', countryId ?? 'all'), PICKER_TTL_MS, () => this.loadStates(countryId));
  }

  private loadStates(countryId?: number) {
    const qb = this.states
      .createQueryBuilder('s')
      .innerJoin(Country, 'c', 'c.id = s.country_id AND c.is_active')
      .where('s.is_active')
      .orderBy('s.name_en', 'ASC');
    if (countryId) qb.andWhere('s.country_id = :countryId', { countryId });
    return qb.getMany();
  }

  listCities(stateId: number) {
    return this.cache.wrap(cacheKey('locations', 'cities', stateId), PICKER_TTL_MS, () =>
      this.cities.find({ where: { stateId, isActive: true }, order: { nameEn: 'ASC' } }),
    );
  }

  listAreas(cityId: number) {
    return this.cache.wrap(cacheKey('locations', 'areas', cityId), PICKER_TTL_MS, () =>
      this.areas.find({ where: { cityId, isActive: true }, order: { nameEn: 'ASC' } }),
    );
  }

  /** Area with its city and state — used when a worker picks their work area. */
  async resolveArea(areaId: number): Promise<ResolvedArea> {
    const area = await this.areas.findOne({ where: { id: areaId } });
    if (!area) throw new AppError('UNKNOWN_AREA', HttpStatus.BAD_REQUEST);
    const city = await this.cities.findOneOrFail({ where: { id: area.cityId } });
    const state = await this.states.findOneOrFail({ where: { id: city.stateId } });
    return { area, city, state };
  }

  async getCity(cityId: number) {
    return this.cities.findOne({ where: { id: cityId } });
  }

  // ------------------------------------------------------------------ admin reads (all rows)
  adminCountries() {
    return this.countries.find({ order: { nameEn: 'ASC' } });
  }

  adminStates(countryId?: number) {
    return this.states.find({ where: countryId ? { countryId } : {}, order: { nameEn: 'ASC' } });
  }

  adminCities(stateId: number) {
    return this.cities.find({ where: { stateId }, order: { nameEn: 'ASC' } });
  }

  adminAreas(cityId: number) {
    return this.areas.find({ where: { cityId }, order: { nameEn: 'ASC' } });
  }

  // ------------------------------------------------------------------ admin writes
  async createCountry(dto: CreateCountryDto, by: AdminActor) {
    const row = await this.countries.save(this.countries.create(dto)).catch((e) => AppError.fromUniqueViolation(e, { field: 'code' }));
    await this.log(by, 'country.create', row.id, dto);
    return row;
  }

  async updateCountry(id: number, dto: UpdateCountryDto, by: AdminActor) {
    const row = await this.countries.findOne({ where: { id } });
    if (!row) throw AppError.notFound({ entity: 'country' });
    Object.assign(row, dto);
    const saved = await this.countries.save(row).catch((e) => AppError.fromUniqueViolation(e));
    await this.log(by, 'country.update', id, dto);
    return saved;
  }

  async createState(dto: CreateStateDto, by: AdminActor) {
    if (!(await this.countries.exist({ where: { id: dto.countryId } }))) throw AppError.notFound({ entity: 'country' });
    const row = await this.states.save(this.states.create(dto)).catch((e) => AppError.fromUniqueViolation(e, { field: 'code_or_name' }));
    await this.log(by, 'state.create', row.id, dto);
    return row;
  }

  async updateState(id: number, dto: UpdateStateDto, by: AdminActor) {
    const row = await this.states.findOne({ where: { id } });
    if (!row) throw AppError.notFound({ entity: 'state' });
    Object.assign(row, dto);
    const saved = await this.states.save(row).catch((e) => AppError.fromUniqueViolation(e));
    await this.log(by, 'state.update', id, dto);
    return saved;
  }

  async createCity(dto: CreateCityDto, by: AdminActor) {
    if (!(await this.states.exist({ where: { id: dto.stateId } }))) throw AppError.notFound({ entity: 'state' });
    const row = await this.cities.save(this.cities.create(dto)).catch((e) => AppError.fromUniqueViolation(e, { field: 'nameEn' }));
    await this.log(by, 'city.create', row.id, dto);
    return row;
  }

  async updateCity(id: number, dto: UpdateCityDto, by: AdminActor) {
    const row = await this.cities.findOne({ where: { id } });
    if (!row) throw AppError.notFound({ entity: 'city' });
    Object.assign(row, dto);
    const saved = await this.cities.save(row).catch((e) => AppError.fromUniqueViolation(e));
    await this.log(by, 'city.update', id, dto);
    return saved;
  }

  async createArea(dto: CreateAreaDto, by: AdminActor) {
    if (!(await this.cities.exist({ where: { id: dto.cityId } }))) throw AppError.notFound({ entity: 'city' });
    const row = await this.areas
      .save(this.areas.create({ cityId: dto.cityId, nameEn: dto.nameEn, nameHi: dto.nameHi, location: point(dto.lat, dto.lng) }))
      .catch((e) => AppError.fromUniqueViolation(e, { field: 'nameEn' }));
    await this.log(by, 'area.create', row.id, dto);
    return row;
  }

  async updateArea(id: number, dto: UpdateAreaDto, by: AdminActor) {
    const row = await this.areas.findOne({ where: { id } });
    if (!row) throw AppError.notFound({ entity: 'area' });
    const { lat, lng, ...rest } = dto;
    Object.assign(row, rest);
    if (lat !== undefined && lng !== undefined) row.location = point(lat, lng);
    const saved = await this.areas.save(row).catch((e) => AppError.fromUniqueViolation(e));
    await this.log(by, 'area.update', id, dto);
    return saved;
  }

  /** Audit + tell caches (this API's and the frontend's) that the location lists changed. */
  private async log(by: AdminActor, action: string, id: number, meta: object) {
    await this.publicData.changed('locations');
    return this.audit.record({ adminId: by.adminId, action, targetType: action.split('.')[0], targetId: String(id), meta: { ...meta }, ip: by.ip });
  }
}
