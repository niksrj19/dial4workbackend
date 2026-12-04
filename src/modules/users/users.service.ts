import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { activeUserKey } from '../../common/auth/jwt-auth.guard';
import { Role, SELF_SERVICE_ROLES, STAFF_ROLES } from '../../common/auth/role.enum';
import { CacheService } from '../../common/cache/cache.service';
import { AppError } from '../../common/errors/app-error';
import { DomainEvents, WorkerChanged } from '../../common/events/domain-events';
import { normalizeIndianPhone } from '../../common/util/phone';
import type { AppConfig } from '../../config/configuration';
import { MeView, UpdateMeDto } from './dto/users.dto';
import { UserDevice } from './entities/user-device.entity';
import { User } from './entities/user.entity';

/** Owns the `users` and `user_devices` tables. Other modules go through this service. */
@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(UserDevice) private readonly devices: Repository<UserDevice>,
    config: ConfigService<AppConfig, true>,
    private readonly events: EventEmitter2,
    private readonly cache: CacheService,
  ) {
    this.phoneVerificationEnabled = config.get('auth.phoneVerificationEnabled', { infer: true });
  }

  /** PHONE_VERIFICATION_ENABLED. When false, nobody is asked for a WhatsApp code. */
  readonly phoneVerificationEnabled: boolean;

  /** A usable contact number: verified, or simply present while verification is switched off. */
  hasUsablePhone(user: Pick<User, 'phone' | 'phoneVerifiedAt'>): boolean {
    return !!user.phone && (!this.phoneVerificationEnabled || !!user.phoneVerifiedAt);
  }

  findById(id: string) {
    return this.users.findOne({ where: { id } });
  }

  async getById(id: string): Promise<User> {
    const user = await this.findById(id);
    if (!user) throw AppError.notFound({ entity: 'user' });
    return user;
  }

  findByPhone(phone: string) {
    return this.users.findOne({ where: { phone } });
  }

  findByEmail(email: string) {
    return this.users.findOne({ where: { email: email.toLowerCase() } });
  }

  findManyByIds(ids: string[]) {
    return ids.length ? this.users.find({ where: { id: In(ids) } }) : Promise.resolve([]);
  }

  createWithPhone(phone: string, extraRoles: Role[] = []) {
    return this.users.save(
      this.users.create({ phone, phoneVerifiedAt: new Date(), roles: [...extraRoles] }),
    );
  }

  createWithEmail(email: string, name: string | null, photoUrl: string | null) {
    return this.users.save(this.users.create({ email: email.toLowerCase(), emailVerifiedAt: new Date(), name, photoUrl, roles: [] }));
  }

  /**
   * After Google sign-in: the account's email is the (verified) Google one. If someone else's
   * account already uses that address, it is left as it is.
   */
  async useGoogleEmail(user: User, email: string): Promise<User> {
    const lower = email.toLowerCase();
    if (user.email === lower && user.emailVerifiedAt) return user;
    const owner = await this.findByEmail(lower);
    if (owner && owner.id !== user.id) return user;
    user.email = lower;
    user.emailVerifiedAt = new Date();
    return this.users.save(user);
  }

  /**
   * Attach a verified phone to an existing account (e.g. a Google user becoming a worker).
   * A number someone else only *typed in* (never verified) goes to the person who proves it.
   */
  async attachVerifiedPhone(userId: string, phone: string): Promise<User> {
    const owner = await this.findByPhone(phone);
    if (owner && owner.id !== userId) {
      if (owner.phoneVerifiedAt) throw new AppError('PHONE_TAKEN', HttpStatus.CONFLICT);
      await this.users.update({ id: owner.id }, { phone: null });
      await this.phoneChanged(owner);
    }
    const user = await this.getById(userId);
    user.phone = phone;
    user.phoneVerifiedAt = new Date();
    const saved = await this.users.save(user);
    await this.phoneChanged(saved);
    return saved;
  }

  async updateMe(userId: string, dto: UpdateMeDto): Promise<User> {
    const user = await this.getById(userId);
    if (dto.name !== undefined) user.name = dto.name.trim();
    if (dto.preferredLanguage !== undefined) user.preferredLanguage = dto.preferredLanguage;
    if (dto.email !== undefined) {
      const email = dto.email.trim().toLowerCase() || null;
      // A Google account's email is its identity: it stays as Google gave it.
      if (user.emailVerifiedAt && email !== user.email) throw new AppError('EMAIL_FROM_GOOGLE', HttpStatus.FORBIDDEN);
      if (email && email !== user.email) {
        const owner = await this.findByEmail(email);
        if (owner && owner.id !== userId) throw new AppError('EMAIL_TAKEN', HttpStatus.CONFLICT);
      }
      user.email = email;
    }
    if (dto.cityId !== undefined) await this.setCity(user, dto.cityId);
    const phoneBefore = user.phone;
    if (dto.phone !== undefined) await this.setTypedPhone(user, dto.phone);
    const saved = await this.users.save(user);
    if (saved.phone !== phoneBefore) await this.phoneChanged(saved);
    return saved;
  }

  /**
   * Number typed in by the person, no OTP (only while verification is off). It is not marked
   * verified, so when verification is switched on these people are asked to confirm it once.
   */
  private async setTypedPhone(user: User, raw: string) {
    if (this.phoneVerificationEnabled) throw new AppError('PHONE_VERIFICATION_REQUIRED', HttpStatus.FORBIDDEN);
    const phone = normalizeIndianPhone(raw);
    if (!phone) throw new AppError('INVALID_PHONE', HttpStatus.BAD_REQUEST);
    if (phone === user.phone) return;
    const owner = await this.findByPhone(phone);
    if (owner && owner.id !== user.id) throw new AppError('PHONE_TAKEN', HttpStatus.CONFLICT);
    user.phone = phone;
    user.phoneVerifiedAt = null;
  }

  /** Search city (and its state). Only active cities can be chosen. */
  private async setCity(user: User, cityId: number | null) {
    if (cityId === null) {
      user.cityId = null;
      user.stateId = null;
      return;
    }
    const [city] = await this.users.query(`SELECT id, state_id AS "stateId" FROM cities WHERE id = $1 AND is_active`, [cityId]);
    if (!city) throw new AppError('UNKNOWN_CITY', HttpStatus.BAD_REQUEST);
    user.cityId = city.id;
    user.stateId = city.stateId;
  }

  /** A worker's number decides whether they can be listed and contacted: re-check their listing. */
  private async phoneChanged(user: User) {
    if (!user.roles.includes(Role.Worker)) return;
    await this.events.emitAsync(DomainEvents.WorkerChanged, { workerId: user.id, reason: 'phone' } satisfies WorkerChanged);
  }

  /** customer / worker only — staff roles can never be self-assigned. */
  async addSelfServiceRole(userId: string, role: Role): Promise<User> {
    if (!(SELF_SERVICE_ROLES as readonly Role[]).includes(role)) {
      throw new AppError('ROLE_NOT_ALLOWED', HttpStatus.FORBIDDEN);
    }
    const user = await this.getById(userId);
    if (role === Role.Worker && this.phoneVerificationEnabled && !user.phoneVerifiedAt) {
      // Workers' numbers are shown to customers, so the number must be proven first.
      throw new AppError('PHONE_NOT_VERIFIED', HttpStatus.FORBIDDEN);
    }
    if (!user.roles.includes(role)) user.roles = [...user.roles, role];
    return this.saveRoles(user);
  }

  /** Replace the staff roles of a user, keeping their customer/worker roles. Super admin only. */
  async setStaffRoles(userId: string, staffRoles: Role[]): Promise<User> {
    const user = await this.getById(userId);
    const keep = user.roles.filter((r) => !(STAFF_ROLES as readonly Role[]).includes(r));
    const valid = staffRoles.filter((r) => (STAFF_ROLES as readonly Role[]).includes(r));
    user.roles = [...new Set([...keep, ...valid])];
    return this.saveRoles(user);
  }

  /** Bootstrap: phones listed in SUPER_ADMIN_PHONES get the role on login. */
  async ensureRole(user: User, role: Role): Promise<User> {
    if (user.roles.includes(role)) return user;
    user.roles = [...user.roles, role];
    return this.saveRoles(user);
  }

  /** Every access token issued so far stops working on its next call (see JwtAuthGuard). */
  async endAllSessions(userId: string): Promise<void> {
    await this.users.query(`UPDATE users SET session_version = session_version + 1 WHERE id = $1`, [userId]);
    this.cache.clear(activeUserKey(userId));
  }

  /** Drop the guard's cached copy of this account, e.g. after it was deleted. */
  forgetCachedAccount(userId: string): void {
    this.cache.clear(activeUserKey(userId));
  }

  /** The API reads roles from the database on each call (cached briefly), so drop the cached copy. */
  private async saveRoles(user: User): Promise<User> {
    const saved = await this.users.save(user);
    this.cache.clear(activeUserKey(user.id));
    return saved;
  }

  async setPhotoUrl(userId: string, photoUrl: string | null): Promise<User> {
    const user = await this.getById(userId);
    user.photoUrl = photoUrl;
    return this.users.save(user);
  }

  async setStatus(userId: string, status: 'active' | 'suspended'): Promise<User> {
    const user = await this.getById(userId);
    user.status = status;
    return this.users.save(user);
  }

  async recordDevice(userId: string, deviceId: string | undefined, userAgent?: string, ip?: string) {
    if (!deviceId) return;
    await this.devices
      .createQueryBuilder()
      .insert()
      .values({ userId, deviceId: deviceId.slice(0, 128), userAgent: userAgent ?? null, ip: ip ?? null })
      .orUpdate(['last_seen', 'user_agent', 'ip'], ['user_id', 'device_id'])
      .execute();
  }

  /** How many different accounts used this device — a fraud signal for admins. */
  countAccountsOnDevice(deviceId: string) {
    return this.devices.count({ where: { deviceId } });
  }

  search(opts: { role?: Role; q?: string; limit: number; offset: number }) {
    const qb = this.users.createQueryBuilder('u').orderBy('u.created_at', 'DESC').take(opts.limit).skip(opts.offset);
    if (opts.role) qb.andWhere(':role = ANY(u.roles)', { role: opts.role });
    if (opts.q) qb.andWhere('(u.name ILIKE :q OR u.phone LIKE :q OR u.email ILIKE :q)', { q: `%${opts.q}%` });
    return qb.getManyAndCount();
  }

  toMe(user: User): MeView {
    return {
      id: user.id,
      name: user.name,
      phone: user.phone,
      phoneVerified: !!user.phoneVerifiedAt,
      phoneVerificationRequired: this.phoneVerificationEnabled,
      emailVerified: !!user.emailVerifiedAt,
      stateId: user.stateId,
      cityId: user.cityId,
      email: user.email,
      photoUrl: user.photoUrl,
      roles: user.roles,
      preferredLanguage: user.preferredLanguage,
    };
  }
}
