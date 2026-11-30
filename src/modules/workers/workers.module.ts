import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgreementsModule } from '../agreements/agreements.module';
import { CatalogModule } from '../catalog/catalog.module';
import { LocationsModule } from '../locations/locations.module';
import { UsersModule } from '../users/users.module';
import { WorkerProfile, WorkerSkill } from './entities/worker.entities';
import { AccountController } from './account.controller';
import { WorkersController } from './workers.controller';
import { WorkersService } from './workers.service';

@Module({
  imports: [TypeOrmModule.forFeature([WorkerProfile, WorkerSkill]), UsersModule, CatalogModule, LocationsModule, AgreementsModule],
  controllers: [WorkersController, AccountController],
  providers: [WorkersService],
  exports: [WorkersService],
})
export class WorkersModule {}
