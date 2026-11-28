import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { DomainEvents, WorkerChanged } from '../../common/events/domain-events';
import { AppError } from '../../common/errors/app-error';
import { sha256 } from '../../common/util/crypto';
import { AnalyticsService } from '../analytics/analytics.service';
import { PublicDataService } from '../public-data/public-data.service';
import { AuditService } from '../audit/audit.service';
import { ConsentItemDto, CONSENT_PURPOSES, PublishAgreementDto } from './dto/agreements.dto';
import { Agreement, AgreementAcceptance, AgreementType, Consent, ConsentPurpose } from './entities/agreement.entities';

/** Versioned legal texts, proof of acceptance, and per-purpose consents. */
@Injectable()
export class AgreementsService {
  constructor(
    @InjectRepository(Agreement) private readonly agreements: Repository<Agreement>,
    @InjectRepository(AgreementAcceptance) private readonly acceptances: Repository<AgreementAcceptance>,
    @InjectRepository(Consent) private readonly consents: Repository<Consent>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly events: EventEmitter2,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditService,
    private readonly publicData: PublicDataService,
  ) {}

  async getCurrent(type: AgreementType, lang: 'hi' | 'en') {
    const current =
      (await this.agreements.findOne({ where: { type, language: lang, isCurrent: true } })) ??
      (await this.agreements.findOne({ where: { type, isCurrent: true } }));
    if (!current) throw AppError.notFound({ entity: 'agreement', type });
    return current;
  }

  /** Publishing makes this text current for its type + language; older versions stay for proof. */
  async publish(dto: PublishAgreementDto, adminId: string) {
    const saved = await this.db.transaction(async (em) => {
      const repo = em.getRepository(Agreement);
      await repo.update({ type: dto.type, language: dto.language, isCurrent: true }, { isCurrent: false });
      const row = await repo.save(
        repo.create({ ...dto, contentHash: sha256(dto.content), isCurrent: true, publishedBy: adminId }),
      );
      await this.publicData.changed('agreements', em); // committed together with the new text
      return row;
    });
    await this.publicData.drain();
    await this.audit.record({ adminId, action: 'agreement.publish', targetType: 'agreement', targetId: saved.id, meta: { type: dto.type, version: dto.version, language: dto.language } });
    return saved;
  }

  async accept(userId: string, agreementId: string, ip?: string, userAgent?: string) {
    const agreement = await this.agreements.findOne({ where: { id: agreementId } });
    if (!agreement) throw AppError.notFound({ entity: 'agreement' });
    if (!agreement.isCurrent) throw new AppError('AGREEMENT_OUTDATED', HttpStatus.CONFLICT);

    const acceptance = await this.acceptances.save(
      this.acceptances.create({ userId, agreementId, contentHash: agreement.contentHash, ip: ip ?? null, userAgent: userAgent ?? null }),
    );
    await this.analytics.track({ eventName: 'agreement_accepted', userId, props: { type: agreement.type, version: agreement.version } });
    await this.events.emitAsync(DomainEvents.WorkerChanged, { workerId: userId, reason: 'agreement' } satisfies WorkerChanged);
    return acceptance;
  }

  /** True if the user accepted the current version (any language) of this agreement type. */
  async hasAcceptedCurrent(userId: string, type: AgreementType): Promise<boolean> {
    const currentIds = (await this.agreements.find({ where: { type, isCurrent: true }, select: { id: true, version: true } }));
    if (!currentIds.length) return false;
    const version = currentIds[0].version;
    const sameVersion = await this.agreements.find({ where: { type, version }, select: { id: true } });
    return this.acceptances.exist({ where: { userId, agreementId: In(sameVersion.map((a) => a.id)) } });
  }

  async listConsents(userId: string) {
    const rows = await this.consents.find({ where: { userId } });
    return CONSENT_PURPOSES.map((purpose) => {
      const row = rows.find((r) => r.purpose === purpose);
      return { purpose, granted: row?.granted ?? false, updatedAt: row?.updatedAt ?? null };
    });
  }

  async setConsents(userId: string, items: ConsentItemDto[]) {
    const now = new Date();
    for (const item of items) {
      await this.consents.upsert(
        {
          userId,
          purpose: item.purpose,
          granted: item.granted,
          grantedAt: item.granted ? now : undefined,
          withdrawnAt: item.granted ? null : now,
          updatedAt: now,
        },
        ['userId', 'purpose'],
      );
      await this.analytics.track({ eventName: 'consent_changed', userId, props: { purpose: item.purpose, granted: item.granted } });
    }
    await this.events.emitAsync(DomainEvents.WorkerChanged, { workerId: userId, reason: 'consent' } satisfies WorkerChanged);
    return this.listConsents(userId);
  }

  async hasConsent(userId: string, purpose: ConsentPurpose): Promise<boolean> {
    return this.consents.exist({ where: { userId, purpose, granted: true } });
  }
}
