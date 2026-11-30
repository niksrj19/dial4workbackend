import { existsSync } from 'fs';
import { createTransport } from 'nodemailer';
import configuration from '../config/configuration';
import { fromHeader, smtpOptions } from '../modules/notifications/channels/email-transport';

/**
 * Sends one test email with the provider set in .env, to check the settings work.
 *
 *   local:      npm run email:test -- you@example.com
 *   production: docker compose exec api npm run email:test:prod -- you@example.com
 *
 * Prints the provider, server and sender (never the password), checks the login, then sends.
 */
// Local: read .env (Node's built-in loader). In Docker the settings already come from api.env.
if (existsSync('.env')) process.loadEnvFile('.env');

async function main() {
  const to = process.argv[2];
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    console.error('Usage: npm run email:test -- you@example.com');
    process.exit(1);
  }
  const email = configuration().email;
  console.log(`Provider: ${email.provider}`);
  if (email.provider === 'none') {
    console.error('EMAIL_PROVIDER is none (or not set) — set EMAIL_PROVIDER, EMAIL_USER and EMAIL_PASSWORD in .env first.');
    process.exit(1);
  }
  if (!email.user || !email.password) {
    console.error('EMAIL_USER and EMAIL_PASSWORD must both be set in .env.');
    process.exit(1);
  }
  const options = smtpOptions(email)!;
  console.log(`Server:   ${options.host}:${options.port} (${options.secure ? 'SSL' : 'STARTTLS'})`);
  console.log(`Login:    ${email.user}`);
  console.log(`From:     ${fromHeader(email)}`);

  const transport = createTransport(options);
  process.stdout.write('Checking login… ');
  await transport.verify();
  console.log('OK');

  process.stdout.write(`Sending to ${to}… `);
  const sentAt = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  const info = await transport.sendMail({
    from: fromHeader(email),
    to,
    subject: 'dial4work test email',
    text: `This is a test email from dial4work, sent with ${email.provider} at ${sentAt}. If you can read this, email is working.`,
    html: `<p>This is a test email from <b>dial4work</b>, sent with <b>${email.provider}</b> at ${sentAt}.</p><p>If you can read this, email is working.</p>`,
  });
  console.log('sent');
  console.log(`Message id: ${info.messageId}`);
  console.log('Check the inbox (and the spam folder).');
}

main().catch((err: unknown) => {
  console.error('\nFailed:', err instanceof Error ? err.message : String(err));
  console.error('Common causes: wrong password, wrong EMAIL_USER, or the port is blocked (try SMTP_PORT=587).');
  process.exit(1);
});
