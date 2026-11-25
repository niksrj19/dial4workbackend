import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EntitlementsService } from './entitlements.service';
import { LedgerEntry, Payment, Plan, Subscription } from './entities/payment.entities';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { RazorpayGateway } from './razorpay.gateway';

@Module({
  imports: [TypeOrmModule.forFeature([Plan, Subscription, Payment, LedgerEntry])],
  controllers: [PaymentsController],
  providers: [PaymentsService, EntitlementsService, RazorpayGateway],
  exports: [EntitlementsService],
})
export class PaymentsModule {}
