import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { AppError } from '../../common/errors/app-error';
import { MessageLog } from './entities/message-log.entity';
import { Notification } from './entities/notification.entity';

export interface NotifyInput {
  userId: string;
  type: string;
  title: { en: string; hi: string };
  body?: { en: string; hi: string };
  data?: Record<string, unknown>;
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(Notification) private readonly notifications: Repository<Notification>,
    @InjectRepository(MessageLog) private readonly logs: Repository<MessageLog>,
  ) {}

  notify(input: NotifyInput) {
    return this.notifications.save(
      this.notifications.create({
        userId: input.userId,
        type: input.type,
        titleEn: input.title.en,
        titleHi: input.title.hi,
        bodyEn: input.body?.en ?? null,
        bodyHi: input.body?.hi ?? null,
        data: input.data ?? {},
      }),
    );
  }

  async listForUser(userId: string, limit: number, offset: number) {
    const [items, total] = await this.notifications.findAndCount({
      where: { userId },
      order: { createdAt: 'DESC' },
      take: limit,
      skip: offset,
    });
    const unread = await this.notifications.count({ where: { userId, readAt: IsNull() } });
    return { items, total, unread, limit, offset };
  }

  /** Scoped by userId so nobody can mark someone else's notification. */
  async markRead(userId: string, id: string) {
    const n = await this.notifications.findOne({ where: { id, userId } });
    if (!n) throw AppError.notFound({ entity: 'notification' });
    if (!n.readAt) {
      n.readAt = new Date();
      await this.notifications.save(n);
    }
    return n;
  }

  logMessage(entry: Partial<MessageLog>) {
    return this.logs.save(this.logs.create(entry));
  }
}
