import 'dotenv/config';
import { vi } from 'vitest';
// Never silently fall back to the application database.
import { assertTestDatabase } from './test-database.js';
assertTestDatabase(process.env.DATABASE_URL_TEST, process.env.DATABASE_URL);
process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;

// Never inherit live email credentials in automated tests.
process.env.RESEND_API_KEY = 're_fixtureOnlyNotARealKey';
process.env.RESEND_TIMEOUT_MS = '10000';

// Never inherit real payment credentials or callback configuration in automated tests.
// Non-empty fixture values prevent a later dotenv import from restoring local secrets.
process.env.PAYSTACK_SECRET_KEY = 'sk_test_fixtureOnlyNotARealKey';
process.env.PAYSTACK_WEBHOOK_SECRET = 'whsec_fixtureOnlyNotARealKey';
process.env.PAYSTACK_CALLBACK_URL = 'http://localhost:5173/payment-return';
vi.stubGlobal(
  'fetch',
  vi.fn(async () => {
    throw new Error('External requests disabled in tests');
  }),
);

process.env.RESEND_WEBHOOK_ENABLED = 'false';
process.env.RESEND_WEBHOOK_SECRET =
  'whsec_' + Buffer.alloc(32, 7).toString('base64');
