import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Role } from '../../common/auth/role.enum';
import { DomainEvents, WorkerChanged } from '../../common/events/domain-events';
import { AppError } from '../../common/errors/app-error';
import { AgreementsService } from '../agreements/agreements.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { CatalogService } from '../catalog/catalog.service';
import { LocationsService } from '../locations/locations.service';
import { UsersService } from '../users/users.service';
import { UpdateWorkerProfileDto } from './dto/workers.dto';
import { WorkerProfile, WorkerSkill } from './entities/worker.entities';

/** What is still missing before a worker shows up in search. Drives the onboarding UI. */
export interface ListingChecklist {
  phoneVerified: boolean;
  hasName: boolean;
  hasSkills: boolean;
  hasArea: boolean;
  hasExperience: boolean;
  agreementAccepted: boolean;
  phoneConsent: boolean;
  accountActive: boolean;
}

export const isChecklistComplete = (c: ListingChecklist) => Object.values(c).every(Boolean);

@Injectable()
export class WorkersService {
  constructor(
    @InjectRepository(WorkerProfile) private readonly profiles: Repository<WorkerProfile>,
    @InjectRepository(WorkerSkill) private readonly workerSkills: Repository<WorkerSkill>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly users: UsersService,
    private readonly catalog: CatalogService,
    private readonly locations: LocationsService,
    private readonly agreements: AgreementsService,
    private readonly analytics: AnalyticsService,
    private readonly events: EventEmitter2,
  ) {}

  /** Profiles are created lazily the first time a worker opens onboarding. */
  async ensureProfile(userId: string): Promise<WorkerProfile> {
    await this.profiles.createQueryBuilder().insert().values({ userId }).orIgnore().execute();
    return this.profiles.findOneOrFail({ where: { userId } });
  }

  findProfile(userId: string) {
    return this.profiles.findOne({ where: { userId } });
  }

  async skillIdsOf(workerId: string): Promise<number[]> {
    return (await this.workerSkills.find({ where: { workerId } })).map((s) => s.skillId);
  }

  async getMyProfile(userId: string) {
    let profile = await this.ensureProfile(userId);
    const skillIds = await this.skillIdsOf(userId);
    const checklist = await this.checklist(userId, profile, skillIds);
    // Self-heal: if the listing state disagrees with the checklist (an event was missed or ran
    // before a change landed), re-run the listing and search update now instead of leaving the
    // worker stuck on "Finish your profile" with everything done.
    if (isChecklistComplete(checklist) !== profile.isListed) {
      await this.emitChanged(userId, 'profile');
      profile = (await this.findProfile(userId)) ?? profile;
    }
    return {
      ...this.view(profile),
      skills: skillIds.map((id) => this.catalog.getSkill(id)).filter(Boolean),
      checklist,
      readyToList: isChecklistComplete(checklist),
    };
  }

  async updateProfile(userId: string, dto: UpdateWorkerProfileDto) {
    await this.ensureProfile(userId);
    // Only the fields that changed are written: saving the whole row could put back a stale
    // is_listed written by the search indexer a moment earlier.
    const patch: Partial<WorkerProfile> = {};
    if (dto.areaId !== undefined) {
      const { area, city, state } = await this.locations.resolveArea(dto.areaId);
      Object.assign(patch, { areaId: area.id, cityId: city.id, stateId: state.id, location: area.location });
    }
    if (dto.experienceBand !== undefined) patch.experienceBand = dto.experienceBand;
    if (dto.travelRadiusKm !== undefined) patch.travelRadiusKm = dto.travelRadiusKm;
    if (dto.bio !== undefined) patch.bio = dto.bio.trim() || null;
    if (Object.keys(patch).length) await this.profiles.update({ userId }, patch as never);
    await this.emitChanged(userId, 'profile');
    return this.getMyProfile(userId);
  }

  /** Replaces the worker's skills in one transaction (no half-updated state). */
  async setSkills(userId: string, skillIds: number[]) {
    this.catalog.assertSkillsExist(skillIds);
    await this.ensureProfile(userId);
    await this.db.transaction(async (em) => {
      await em.getRepository(WorkerSkill).delete({ workerId: userId });
      await em.getRepository(WorkerSkill).insert(skillIds.map((skillId) => ({ workerId: userId, skillId })));
    });
    await this.emitChanged(userId, 'skills');
    return this.getMyProfile(userId);
  }

  async setAvailability(userId: string, isAvailable: boolean) {
    await this.ensureProfile(userId);
    await this.profiles.update({ userId }, { isAvailable });
    await this.emitChanged(userId, 'availability');
    return { isAvailable };
  }

  async checklist(userId: string, profile?: WorkerProfile | null, skillIds?: number[]): Promise<ListingChecklist> {
    const user = await this.users.getById(userId);
    profile = profile ?? (await this.findProfile(userId));
    skillIds = skillIds ?? (await this.skillIdsOf(userId));
    return {
      // Verified number — or just a number while phone verification is switched off.
      phoneVerified: this.users.hasUsablePhone(user),
      hasName: !!user.name,
      hasSkills: skillIds.length > 0,
      hasArea: !!profile?.areaId,
      hasExperience: !!profile?.experienceBand,
      agreementAccepted: await this.agreements.hasAcceptedCurrent(userId, 'worker_partner'),
      phoneConsent: await this.agreements.hasConsent(userId, 'show_phone'),
      accountActive: user.status === 'active' && user.roles.includes(Role.Worker),
    };
  }

  /** Is the listing checklist complete right now? null = the user has no worker profile. Fresh reads only. */
  async isReadyToList(workerId: string): Promise<boolean | null> {
    const profile = await this.findProfile(workerId);
    if (!profile) return null;
    return isChecklistComplete(await this.checklist(workerId, profile));
  }

  /**
   * Writes the listing state inside the search indexer's transaction, touching only the listing
   * columns (never a stale copy of the whole row). Completing the profile also makes the worker
   * "available" again. Returns true when this is the worker's first listing ever.
   */
  async applyListing(workerId: string, listed: boolean, em: EntityManager): Promise<boolean> {
    const result = await em.query(
      `UPDATE worker_profiles w
          SET is_listed = $2,
              listed_at = CASE WHEN $2 AND w.listed_at IS NULL THEN now() ELSE w.listed_at END,
              is_available = CASE WHEN $2 AND NOT w.is_listed THEN true ELSE w.is_available END
         FROM (SELECT listed_at FROM worker_profiles WHERE user_id = $1 FOR UPDATE) old
        WHERE w.user_id = $1
        RETURNING (old.listed_at IS NULL AND $2) AS "firstTime"`,
      [workerId, listed],
    );
    // TypeORM returns [rows, rowCount] for UPDATE … RETURNING.
    const rows = (Array.isArray(result[0]) ? result[0] : result) as { firstTime: boolean }[];
    return !!rows[0]?.firstTime;
  }

  /** After the first listing is committed: analytics + WorkerListed (referral qualifies, inviter's bonus). */
  async afterFirstListed(workerId: string) {
    const profile = await this.findProfile(workerId);
    await this.analytics.track({ eventName: 'worker_listed', userId: workerId, workerId, cityId: profile?.cityId, areaId: profile?.areaId });
    await this.events.emitAsync(DomainEvents.WorkerListed, { workerId });
  }

  /** Public profile for customers. Phone number is NOT included — that needs a reveal (lead). */
  async getPublicProfile(workerId: string) {
    const profile = await this.findProfile(workerId);
    if (!profile?.isListed) throw AppError.notFound({ entity: 'worker' });
    const user = await this.users.getById(workerId);
    const photoConsent = await this.agreements.hasConsent(workerId, 'show_photo');
    const skillIds = await this.skillIdsOf(workerId);
    const [stats] = await this.db.query(
      `SELECT COALESCE(max(avg_rating), 0)::float AS "avgRating", COALESCE(max(review_count), 0)::int AS "reviewCount",
              COALESCE(max(verified_jobs), 0)::int AS "verifiedJobs", count(*)::int AS "searchRows"
       FROM worker_search WHERE worker_id = $1`,
      [workerId],
    );
    const area = profile.areaId ? (await this.locations.resolveArea(profile.areaId)).area : null;
    return {
      id: workerId,
      name: user.name,
      photoUrl: photoConsent ? user.photoUrl : null,
      experienceBand: profile.experienceBand,
      // Out of search (e.g. no plan and no free leads left) = can't be contacted right now.
      isAvailable: profile.isAvailable && stats.searchRows > 0,
      area: area ? { id: area.id, nameEn: area.nameEn, nameHi: area.nameHi } : null,
      skills: skillIds.map((id) => this.catalog.getSkill(id)).filter(Boolean),
      avgRating: stats.avgRating,
      reviewCount: stats.reviewCount,
      verifiedJobs: stats.verifiedJobs,
    };
  }

  /** Admin: fix a worker's area when the chosen one was wrong. */
  async adminSetArea(workerId: string, areaId: number) {
    const profile = await this.findProfile(workerId);
    if (!profile) throw AppError.notFound({ entity: 'worker' });
    return this.updateProfile(workerId, { areaId });
  }

  private async emitChanged(workerId: string, reason: WorkerChanged["reason"]) {
    await this.events.emitAsync(DomainEvents.WorkerChanged, { workerId, reason } satisfies WorkerChanged);
  }

  private view(p: WorkerProfile) {
    return {
      userId: p.userId,
      bio: p.bio,
      experienceBand: p.experienceBand,
      stateId: p.stateId,
      cityId: p.cityId,
      areaId: p.areaId,
      travelRadiusKm: p.travelRadiusKm,
      isAvailable: p.isAvailable,
      isListed: p.isListed,
      listedAt: p.listedAt,
    };
  }
}
