import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createTransport, Transporter } from 'nodemailer';
import { Repository } from 'typeorm';
import { AppConfig } from '../../../config/configuration';
import { MessageLog } from '../entities/message-log.entity';

export interface EmailMessage {
  to: string;
  template: string;
  subject: string;
  text: string;
  /** Optional HTML version; mail apps that can't show HTML use `text`. */
  html?: string;
}

/**
 * Sends email through Gmail SMTP (app password). Without credentials it only logs —
 * so local development never sends real mail. Gmail allows roughly 500 mails/day;
 * swap the transport for SES/Brevo later without touching callers.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly transport: Transporter | null;
  private readonly from: string;

  constructor(
    config: ConfigService<AppConfig, true>,
    @InjectRepository(MessageLog) private readonly logs: Repository<MessageLog>,
  ) {
    const { user, appPassword } = config.get('gmail', { infer: true });
    this.from = user;
    this.transport = user && appPassword ? createTransport({ service: 'gmail', auth: { user, pass: appPassword } }) : null;
  }

  async send(msg: EmailMessage): Promise<void> {
    if (!this.transport) {
      this.logger.log(`[email:dev] to=${msg.to} subject="${msg.subject}"`);
      await this.logs.save({ channel: 'console', recipient: msg.to, template: msg.template, status: 'sent' });
      return;
    }
    try {
      const info = await this.transport.sendMail({ from: this.from, to: msg.to, subject: msg.subject, text: msg.text, ...(msg.html ? { html: msg.html } : {}) });
      await this.logs.save({ channel: 'email', recipient: msg.to, template: msg.template, status: 'sent', providerRef: info.messageId });
    } catch (err) {
      await this.logs.save({ channel: 'email', recipient: msg.to, template: msg.template, status: 'failed', error: String(err) });
      this.logger.warn(`Email to ${msg.to} failed: ${String(err)}`);
    }
  }
}
