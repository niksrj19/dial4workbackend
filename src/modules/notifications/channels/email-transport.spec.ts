import { EmailConfig, fromHeader, smtpOptions } from './email-transport';

const base: EmailConfig = { provider: 'hostinger', user: 'admin@dial4work.com', password: 'x', from: '', fromName: 'dial4work', host: '', port: null, secure: null };

describe('email transport', () => {
  it('none → nothing is sent', () => {
    expect(smtpOptions({ ...base, provider: 'none' })).toBeNull();
  });
  it('hostinger preset: smtp.hostinger.com, 587 SSL', () => {
    expect(smtpOptions(base)).toMatchObject({ host: 'smtp.hostinger.com', port: 587, secure: true, auth: { user: 'admin@dial4work.com' } });
  });
  it('hostinger on 587 uses STARTTLS', () => {
    expect(smtpOptions({ ...base, port: 587 })).toMatchObject({ host: 'smtp.hostinger.com', port: 587, secure: false, requireTLS: true });
  });
  it('gmail preset', () => {
    expect(smtpOptions({ ...base, provider: 'gmail' })).toMatchObject({ host: 'smtp.gmail.com', port: 587, secure: true });
  });
  it('custom smtp needs a host', () => {
    expect(() => smtpOptions({ ...base, provider: 'smtp' })).toThrow('SMTP_HOST');
    expect(smtpOptions({ ...base, provider: 'smtp', host: 'smtp-relay.brevo.com', port: 587 })).toMatchObject({ host: 'smtp-relay.brevo.com', secure: false });
  });
  it('from header uses the display name', () => {
    expect(fromHeader(base)).toBe('"dial4work" <admin@dial4work.com>');
    expect(fromHeader({ ...base, from: 'no-reply@dial4work.com' })).toBe('"dial4work" <no-reply@dial4work.com>');
  });
});
