import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditService } from './audit.service';
import { AdminAuditLog } from './entities/admin-audit-log.entity';

/** Global so any module with staff actions can record them without import gymnastics. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AdminAuditLog])],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
