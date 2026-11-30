import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createTransport, Transporter } from 'nodemailer';
import { Repository } from 'typeorm';
import { AppConfig } from '../../../config/configuration';
import { MessageLog } from '../entities/message-log.entity';
import { fromHeader, smtpOptions } from './email-transport';

export interface EmailMessage {
  to: string;
  template: string;
  subject: string;
  text: string;
  /** Optional HTML version; mail apps that can't show HTML use `text`. */
  html?: string;
}

/**
 * Sends email over SMTP through the provider chosen in .env (EMAIL_PROVIDER: hostinger, gmail,
 * or any SMTP service). With EMAIL_PROVIDER=none it only logs, so local development never sends
 * real mail. Callers don't know or care which provider is used.
 */
@Injectable()
export class EmailService implements OnModuleInit {
  private readonly logger = new Logger(EmailService.name);
  private readonly transport: Transporter | null;
  private readonly from: string;
  private readonly provider: string;

  constructor(
    config: ConfigService<AppConfig, true>,
    @InjectRepository(MessageLog) private readonly logs: Repository<MessageLog>,
  ) {
    const email = config.get('email', { infer: true });
    this.provider = email.provider;
    this.from = fromHeader(email);
    const options = email.user && email.password ? smtpOptions(email) : null;
    this.transport = options ? createTransport(options) : null;
  }

  /** Checks the login once at startup (in the background, never delaying boot) so a wrong password shows in the logs. */
  onModuleInit() {
    if (!this.transport) {
      this.logger.log('Email: not configured (EMAIL_PROVIDER=none) — emails are only logged');
      return;
    }
    this.transport.verify().then(
      () => this.logger.log(`Email: ${this.provider} ready, sending as ${this.from}`),
      (err: unknown) => this.logger.error(`Email: ${this.provider} login failed — check EMAIL_USER / EMAIL_PASSWORD: ${err instanceof Error ? err.message : String(err)}`),
    );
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
