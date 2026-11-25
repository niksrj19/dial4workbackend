import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppError } from '../../common/errors/app-error';
import { CreateAreaDto, CreateCityDto, CreateStateDto } from './dto/locations.dto';
import { Area, City, State } from './entities/location.entities';

export interface ResolvedArea {
  area: Area;
  city: City;
  state: State;
}

/** States → cities → areas. Read-heavy and rarely changed, so responses are cache-friendly. */
@Injectable()
export class LocationsService {
  constructor(
    @InjectRepository(State) private readonly states: Repository<State>,
    @InjectRepository(City) private readonly cities: Repository<City>,
    @InjectRepository(Area) private readonly areas: Repository<Area>,
  ) {}

  listStates() {
    return this.states.find({ order: { nameEn: 'ASC' } });
  }

  listCities(stateId: number) {
    return this.cities.find({ where: { stateId }, order: { nameEn: 'ASC' } });
  }

  listAreas(cityId: number) {
    return this.areas.find({ where: { cityId }, order: { nameEn: 'ASC' } });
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

  createState(dto: CreateStateDto) {
    return this.states.save(this.states.create({ ...dto, code: dto.code.toUpperCase() }));
  }

  async createCity(dto: CreateCityDto) {
    if (!(await this.states.exist({ where: { id: dto.stateId } }))) throw AppError.notFound({ entity: 'state' });
    return this.cities.save(this.cities.create(dto));
  }

  async createArea(dto: CreateAreaDto) {
    if (!(await this.cities.exist({ where: { id: dto.cityId } }))) throw AppError.notFound({ entity: 'city' });
    const location = dto.lat !== undefined && dto.lng !== undefined ? { type: 'Point' as const, coordinates: [dto.lng, dto.lat] as [number, number] } : null;
    return this.areas.save(this.areas.create({ cityId: dto.cityId, nameEn: dto.nameEn, nameHi: dto.nameHi, location }));
  }
}
