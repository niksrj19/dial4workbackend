import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationsModule } from '../notifications/notifications.module';
import { UsersModule } from '../users/users.module';
import { BillingNotifier } from './billing-notifier';
import { EntitlementsService } from './entitlements.service';
import { LeadBonus, LedgerEntry, Payment, PaymentEvent, Plan, Subscription } from './entities/payment.entities';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { RazorpayGateway } from './razorpay.gateway';

@Module({
  imports: [TypeOrmModule.forFeature([Plan, Subscription, Payment, LedgerEntry, PaymentEvent, LeadBonus]), NotificationsModule, UsersModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, EntitlementsService, RazorpayGateway, BillingNotifier],
  exports: [EntitlementsService, BillingNotifier],
})
export class PaymentsModule {}
