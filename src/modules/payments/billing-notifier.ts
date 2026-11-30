import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';
import { EmailService } from '../notifications/channels/email.service';
import { noticeEmail } from '../notifications/email-templates';
import { NotificationsService } from '../notifications/notifications.service';
import { UsersService } from '../users/users.service';

type Pair = { en: string; hi: string };

/** In-app notification + email (when the worker has one) about leads and plans. Never throws. */
@Injectable()
export class BillingNotifier {
  private readonly logger = new Logger(BillingNotifier.name);
  private readonly appUrl: string;

  constructor(
    private readonly notifications: NotificationsService,
    private readonly email: EmailService,
    private readonly users: UsersService,
    config: ConfigService<AppConfig, true>,
  ) {
    this.appUrl = config.get('publicAppUrl', { infer: true }).replace(/\/$/, '');
  }

  private async send(workerId: string, type: string, title: Pair, body: Pair, data: Record<string, unknown> = {}) {
    try {
      await this.notifications.notify({ userId: workerId, type, title, body, data });
      const user = await this.users.findById(workerId);
      if (user?.email) {
        await this.email.send({
          to: user.email,
          template: type,
          ...noticeEmail({ lang: user.preferredLanguage, subject: title, heading: title, body, button: { en: 'Open plans', hi: 'प्लान देखें' }, link: `${this.appUrl}/worker/plan` }),
        });
      }
    } catch (err) {
      this.logger.warn(`Could not send ${type} to ${workerId}: ${err instanceof Error ? err.message : err}`);
    }
  }

  leadsLow(workerId: string, left: number) {
    return this.send(workerId, 'leads_low', { en: `${left} free leads left`, hi: `${left} फ्री लीड बाकी` }, {
      en: 'After that customers won’t see you until you pick a plan: ₹25 for 30 days or ₹250 for a year.',
      hi: 'इसके बाद प्लान लेने तक ग्राहक आपको नहीं देख पाएँगे: ₹25 में 30 दिन या ₹250 में पूरा साल।',
    }, { left });
  }

  leadsOver(workerId: string) {
    return this.send(workerId, 'leads_over', { en: 'You’re hidden from search', hi: 'आप खोज में नहीं दिख रहे' }, {
      en: 'Your free leads are used up. Pick a plan to show your number to customers again.',
      hi: 'आपकी फ्री लीड खत्म हो गई हैं। ग्राहकों को फिर से नंबर दिखाने के लिए प्लान लें।',
    });
  }

  planActive(workerId: string, until: Date) {
    const d = until.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
    return this.send(workerId, 'plan_active', { en: 'Payment received — you’re visible', hi: 'भुगतान मिल गया — आप दिख रहे हैं' }, {
      en: `Your plan is active until ${d}. Customers can find and call you.`,
      hi: `आपका प्लान ${d} तक चालू है। ग्राहक आपको खोज कर कॉल कर सकते हैं।`,
    }, { until: until.toISOString() });
  }

  planEndingSoon(workerId: string, until: Date) {
    const d = until.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
    return this.send(workerId, 'plan_ending', { en: `Your plan ends on ${d}`, hi: `आपका प्लान ${d} को खत्म होगा` }, {
      en: 'Renew now to keep showing up in search. The new days are added after your current plan.',
      hi: 'खोज में दिखते रहने के लिए अभी रिन्यू करें। नए दिन मौजूदा प्लान के बाद जुड़ेंगे।',
    }, { until: until.toISOString() });
  }

  bonusAdded(workerId: string, leads: number) {
    return this.send(workerId, 'referral_bonus', { en: `+${leads} free leads`, hi: `+${leads} फ्री लीड` }, {
      en: 'Someone you invited is now live on dial4work. Thank you!',
      hi: 'आपके बुलाए हुए व्यक्ति की प्रोफ़ाइल dial4work पर चालू हो गई है। धन्यवाद!',
    }, { leads });
  }

  refunded(workerId: string, amountPaise: number) {
    const rupees = `₹${(amountPaise / 100).toLocaleString('en-IN')}`;
    return this.send(workerId, 'payment_refunded', { en: `${rupees} refunded`, hi: `${rupees} वापस किए गए` }, {
      en: 'The money goes back to the same account or UPI in 5–7 working days.',
      hi: 'पैसे 5–7 कामकाजी दिनों में उसी खाते या UPI में वापस आ जाएँगे।',
    });
  }
}
