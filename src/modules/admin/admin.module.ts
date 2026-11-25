import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { WorkersModule } from '../workers/workers.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

/** Staff tools that span modules (user status, roles, fraud). Domain-specific admin routes live in their own modules. */
@Module({
  imports: [UsersModule, AuthModule, WorkersModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
