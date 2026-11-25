import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AdminAuditLog } from './entities/admin-audit-log.entity';

export interface AuditEntry {
  adminId: string;
  action: string;
  targetType?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
  ip?: string;
}

@Injectable()
export class AuditService {
  constructor(@InjectRepository(AdminAuditLog) private readonly logs: Repository<AdminAuditLog>) {}

  record(entry: AuditEntry) {
    return this.logs.insert({
      adminId: entry.adminId,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      meta: (entry.meta ?? {}) as never,
      ip: entry.ip ?? null,
    });
  }

  list(limit: number, offset: number, adminId?: string) {
    return this.logs.findAndCount({
      where: adminId ? { adminId } : {},
      order: { createdAt: 'DESC' },
      take: limit,
      skip: offset,
    });
  }
}
