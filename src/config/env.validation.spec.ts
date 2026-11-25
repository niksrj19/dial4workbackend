import { envValidationSchema } from './env.validation';

const base = {
  DB_HOST: 'localhost',
  DB_USER: 'postgres',
  DB_PASSWORD: 'x',
  DB_NAME: 'db',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  OTP_PEPPER: 'pepper-123',
  SECRETS_MASTER_KEY: Buffer.alloc(32).toString('base64'),
};

describe('envValidationSchema', () => {
  it('accepts a valid environment', () => {
    expect(envValidationSchema.validate(base).error).toBeUndefined();
  });

  it('requires a refresh secret different from the access secret', () => {
    expect(envValidationSchema.validate({ ...base, JWT_REFRESH_SECRET: base.JWT_ACCESS_SECRET }).error?.message).toContain('different');
    expect(envValidationSchema.validate({ ...base, JWT_REFRESH_SECRET: undefined }).error).toBeDefined();
  });

  it('refuses the console OTP channel in production', () => {
    expect(envValidationSchema.validate({ ...base, NODE_ENV: 'production', OTP_CHANNEL: 'console' }).error).toBeDefined();
  });
});
