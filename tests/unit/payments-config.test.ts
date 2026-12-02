import { it, expect } from 'vitest';
import { parseEnv } from '@/config/env.js';
const base = {
  DATABASE_URL: 'mysql://test:test@localhost/cadna_test',
  CORS_ORIGINS: 'http://localhost:5173',
  AUTH_ENCRYPTION_KEY: '1'.repeat(64),
};
it('allows payments to remain disabled without affecting other modules', () => {
  expect(parseEnv(base).PAYSTACK_SECRET_KEY).toBeUndefined();
});
it('accepts configured test payments and an optional webhook signing secret', () => {
  const parsed = parseEnv({
    ...base,
    PAYSTACK_SECRET_KEY: 'sk_test_fixture',
    PAYSTACK_CALLBACK_URL: 'http://localhost:5173/payment-return',
    PAYSTACK_WEBHOOK_SECRET: 'whsec_fixture',
  });
  expect(parsed.PAYSTACK_CALLBACK_URL).toBe(
    'http://localhost:5173/payment-return',
  );
});
it.each([
  { PAYSTACK_SECRET_KEY: 'sk_test_privateFixture' },
  { PAYSTACK_CALLBACK_URL: 'http://localhost:5173/payment-return' },
  { PAYSTACK_WEBHOOK_SECRET: 'whsec_privateFixture' },
  {
    PAYSTACK_SECRET_KEY: 'invalidPrivateFixture',
    PAYSTACK_CALLBACK_URL: 'http://localhost:5173/payment-return',
  },
  {
    PAYSTACK_SECRET_KEY: 'sk_test_privateFixture',
    PAYSTACK_CALLBACK_URL: 'ftp://example.test/return',
  },
  {
    PAYSTACK_SECRET_KEY: 'sk_test_privateFixture',
    PAYSTACK_CALLBACK_URL: 'https://user:privateFixture@example.test/return',
  },
  {
    PAYSTACK_SECRET_KEY: 'sk_test_privateFixture',
    PAYSTACK_CALLBACK_URL: 'https://example.test/return#fragment',
  },
])(
  'rejects incomplete/invalid payment settings without exposing values %#',
  (changes) => {
    expect(() => parseEnv({ ...base, ...changes })).toThrow(
      'Invalid environment:',
    );
    expect(() => parseEnv({ ...base, ...changes })).not.toThrow(
      'privateFixture',
    );
  },
);
it('requires HTTPS callbacks in production', () => {
  const production = {
    ...base,
    NODE_ENV: 'production',
    SELLER_APP_URL: 'https://seller.example.test',
    APP_URL: 'https://shop.example.test',
    ADMIN_APP_URL: 'https://admin.example.test',
    MAIL_TRANSPORT: 'smtp',
    SMTP_HOST: 'mail.example.test',
    PAYSTACK_SECRET_KEY: 'sk_live_fixture',
    PAYSTACK_CALLBACK_URL: 'http://shop.example.test/return',
  };
  expect(() => parseEnv(production)).toThrow('PAYSTACK_CALLBACK_URL');
  expect(
    parseEnv({
      ...production,
      PAYSTACK_CALLBACK_URL: 'https://shop.example.test/return',
    }).NODE_ENV,
  ).toBe('production');
});
