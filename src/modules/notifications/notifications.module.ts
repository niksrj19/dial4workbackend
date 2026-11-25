import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailService } from './channels/email.service';
import { WhatsAppClient } from './channels/whatsapp.client';
import { MessageLog } from './entities/message-log.entity';
import { Notification } from './entities/notification.entity';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

/** Cross-cutting: available to every module without importing it. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Notification, MessageLog])],
  controllers: [NotificationsController],
  providers: [NotificationsService, EmailService, WhatsAppClient],
  exports: [NotificationsService, EmailService, WhatsAppClient],
})
export class NotificationsModule {}
