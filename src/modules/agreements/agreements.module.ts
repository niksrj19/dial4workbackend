import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgreementsController } from './agreements.controller';
import { AgreementsService } from './agreements.service';
import { Agreement, AgreementAcceptance, Consent } from './entities/agreement.entities';

@Module({
  imports: [TypeOrmModule.forFeature([Agreement, AgreementAcceptance, Consent])],
  controllers: [AgreementsController],
  providers: [AgreementsService],
  exports: [AgreementsService],
})
export class AgreementsModule {}
