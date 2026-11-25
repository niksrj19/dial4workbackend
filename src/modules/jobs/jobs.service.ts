import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import PgBoss from 'pg-boss';
import { AppConfig } from '../../config/configuration';

type Handler = (data: Record<string, unknown>) => Promise<void>;

/**
 * Background jobs on top of pg-boss (stored in Postgres — no Redis needed).
 * Domain modules register their own handlers; this module knows nothing about them.
 * With JOBS_ENABLED=false (tests) nothing is started and `send` is a no-op.
 */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(JobsService.name);
  private boss: PgBoss | null = null;
  private readonly handlers = new Map<string, Handler>();
  private readonly schedules = new Map<string, string>();

  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  get enabled() {
    return this.config.get('jobsEnabled', { infer: true });
  }

  /** Register a handler. Call from a module's onModuleInit. */
  register(name: string, handler: Handler) {
    this.handlers.set(name, handler);
  }

  /** Run `name` on a cron schedule (India time). */
  scheduleCron(name: string, cron: string) {
    this.schedules.set(name, cron);
  }

  async send(name: string, data: Record<string, unknown>, startAfterSeconds = 0): Promise<string | null> {
    if (!this.boss) return null;
    return this.boss.send(name, data, { startAfter: startAfterSeconds, retryLimit: 3, retryBackoff: true });
  }

  async onApplicationBootstrap() {
    if (!this.enabled) return;
    const db = this.config.get('db', { infer: true });
    this.boss = new PgBoss({
      host: db.host,
      port: db.port,
      user: db.user,
      password: db.password,
      database: db.name,
      schema: 'pgboss',
    });
    this.boss.on('error', (err) => this.logger.error(`pg-boss: ${String(err)}`));
    await this.boss.start();

    for (const [name, handler] of this.handlers) {
      await this.boss.createQueue(name);
      await this.boss.work(name, async (jobs) => {
        for (const job of jobs) await handler((job.data ?? {}) as Record<string, unknown>);
      });
    }
    for (const [name, cron] of this.schedules) await this.boss.schedule(name, cron, {}, { tz: 'Asia/Kolkata' });
    this.logger.log(`Jobs started: ${[...this.handlers.keys()].join(', ') || 'none'}`);
  }

  async onModuleDestroy() {
    await this.boss?.stop({ graceful: true, timeout: 10_000 });
  }
}
