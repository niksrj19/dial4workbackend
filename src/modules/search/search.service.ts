import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuthUser } from '../../common/auth/auth-user';
import { AnalyticsService } from '../analytics/analytics.service';
import { CatalogService } from '../catalog/catalog.service';
import { LocationsService } from '../locations/locations.service';
import { SearchWorkersQueryDto } from './dto/search.dto';

const FEW_RESULTS = 5;

/**
 * Worker search over `worker_search`. Every query is index-backed:
 *  - area / city / state + skill → btree (… , skill_id, rating_score DESC)
 *  - distance sort → GIST (skill_id, location) with the <-> operator
 */
@Injectable()
export class SearchService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly catalog: CatalogService,
    private readonly locations: LocationsService,
    private readonly analytics: AnalyticsService,
  ) {}

  async searchWorkers(q: SearchWorkersQueryDto, user?: AuthUser) {
    const skillId = q.skillId ?? this.catalog.suggest(q.q ?? '')[0]?.skillId;
    if (!skillId) {
      await this.logSearch(q, user, null, []);
      return { skill: null, items: [], total: 0, limit: q.limit, offset: q.offset, suggestWiderArea: false };
    }

    // The distance origin: the chosen area's centre (phase 1 has no GPS).
    let originGeoJson: string | null = null;
    let cityId = q.cityId;
    if (q.areaId) {
      const { area, city } = await this.locations.resolveArea(q.areaId);
      cityId = city.id;
      if (area.location) originGeoJson = JSON.stringify(area.location);
    }

    const params: unknown[] = [skillId];
    const where = ['ws.skill_id = $1', 'ws.is_available = true'];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (q.areaId) add('ws.area_id = ?', q.areaId);
    else if (cityId) add('ws.city_id = ?', cityId);
    else if (q.stateId) add('ws.state_id = ?', q.stateId);
    if (q.minRating) add('ws.avg_rating >= ?', q.minRating);
    // Name filter: plain "contains", with % and _ typed by the person treated as normal characters.
    if (q.name) add(`ws.name ILIKE ? ESCAPE '\\'`, `%${q.name.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const whereSql = where.join(' AND ');
    const [{ total }] = await this.db.query(`SELECT count(*)::int AS total FROM worker_search ws JOIN worker_profiles wp ON wp.user_id = ws.worker_id AND wp.is_listed WHERE ${whereSql}`, [...params]);

    let distanceSql = 'NULL::float';
    let orderSql = 'ws.rating_score DESC, ws.review_count DESC, ws.worker_id';
    if (originGeoJson) {
      params.push(originGeoJson);
      const origin = `ST_GeomFromGeoJSON($${params.length})::geography`;
      distanceSql = `round((ST_Distance(ws.location, ${origin}) / 1000)::numeric, 1)::float`;
      if (q.sort === 'distance') orderSql = `ws.location <-> ${origin}, ws.rating_score DESC`;
    }
    params.push(q.limit, q.offset);
    const items = await this.db.query(
      `SELECT ws.worker_id AS id, ws.name, ws.photo_url AS "photoUrl", ws.experience_band AS "experienceBand",
              ws.avg_rating::float AS "avgRating", ws.review_count AS "reviewCount", ws.verified_jobs AS "verifiedJobs",
              ws.area_id AS "areaId", a.name_en AS "areaEn", a.name_hi AS "areaHi", ${distanceSql} AS "distanceKm"
       FROM worker_search ws JOIN areas a ON a.id = ws.area_id
            JOIN worker_profiles wp ON wp.user_id = ws.worker_id AND wp.is_listed
       WHERE ${whereSql}
       ORDER BY ${orderSql}
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    // Typing in the name box or paging is not a new search: only the first page counts for analytics.
    if (!q.name && q.offset === 0) await this.logSearch(q, user, skillId, items.map((i: { id: string }) => i.id), cityId);
    const skill = this.catalog.getSkill(skillId)!;
    return {
      skill: { id: skill.id, nameEn: skill.nameEn, nameHi: skill.nameHi },
      items,
      total,
      limit: q.limit,
      offset: q.offset,
      /** True when an area filter returned few workers — the app can offer "All areas". */
      suggestWiderArea: !!q.areaId && total < FEW_RESULTS,
    };
  }

  private async logSearch(q: SearchWorkersQueryDto, user: AuthUser | undefined, skillId: number | null, workerIds: string[], cityId?: number) {
    const base = {
      userId: user?.id ?? null,
      role: user?.roles?.[0] ?? null,
      skillId,
      stateId: q.stateId ?? null,
      cityId: cityId ?? q.cityId ?? null,
      areaId: q.areaId ?? null,
    };
    const term = q.q?.trim().toLowerCase();
    await this.analytics.track({ ...base, eventName: 'search_performed', props: { term, workerIds: workerIds.slice(0, 20), resultCount: workerIds.length, offset: q.offset } });
    if (workerIds.length === 0 && q.offset === 0) await this.analytics.track({ ...base, eventName: 'search_zero_results', props: { term } });
  }
}
