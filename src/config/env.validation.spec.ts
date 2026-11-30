import { envValidationSchema } from './env.validation';

const base = {
  DB_HOST: 'localhost',
  DB_USER: 'postgres',
  DB_PASSWORD: 'x',
  DB_NAME: 'db',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  OTP_PEPPER: 'pepper-123',
};

describe('envValidationSchema', () => {
  it('accepts a valid environment', () => {
    expect(envValidationSchema.validate(base).error).toBeUndefined();
  });

  it('requires a refresh secret different from the access secret', () => {
    expect(envValidationSchema.validate({ ...base, JWT_REFRESH_SECRET: base.JWT_ACCESS_SECRET }).error?.message).toContain('different');
    expect(envValidationSchema.validate({ ...base, JWT_REFRESH_SECRET: undefined }).error).toBeDefined();
  });

  it('accepts only real-looking Razorpay key ids', () => {
    expect(envValidationSchema.validate({ ...base, RAZORPAY_KEY_ID: 'rzp_test_AbC123' }).error).toBeUndefined();
    expect(envValidationSchema.validate({ ...base, RAZORPAY_KEY_ID: 'not-a-key' }).error).toBeDefined();
  });

  it('refuses the console OTP channel in production', () => {
    expect(envValidationSchema.validate({ ...base, NODE_ENV: 'production', OTP_CHANNEL: 'console' }).error).toBeDefined();
  });
});
