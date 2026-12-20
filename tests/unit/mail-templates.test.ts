import { afterEach, expect, it } from 'vitest';
import { env } from '@/config/env.js';
import {
  renderMail,
  trustedAppUrl,
  type TemplateInput,
} from '@/lib/mail/mail.templates.js';
import { mailBrand } from '@/lib/mail/mail.brand.js';
const original = { ...env };
afterEach(() => Object.assign(env, original));
export const samples: TemplateInput[] = [
  { kind: 'welcome', audience: 'customer', to: 'synthetic@example.test' },
  {
    kind: 'password-reset',
    audience: 'customer',
    to: 'synthetic@example.test',
    token: 'PREVIEW-NOT-A-TOKEN',
  },
  { kind: 'password-changed', audience: 'admin', to: 'synthetic@example.test' },
  {
    kind: 'seller-invitation',
    audience: 'seller',
    to: 'synthetic@example.test',
    token: 'PREVIEW-NOT-A-TOKEN',
  },
  {
    kind: 'seller-activated',
    audience: 'seller',
    to: 'synthetic@example.test',
  },
  {
    kind: 'product-approved',
    audience: 'seller',
    to: 'synthetic@example.test',
    productName: 'Synthetic product',
  },
  {
    kind: 'product-rejected',
    audience: 'seller',
    to: 'synthetic@example.test',
    productName: 'Synthetic product',
  },
  {
    kind: 'seller-order',
    audience: 'seller',
    to: 'synthetic@example.test',
    reference: 'PREVIEW-ORDER',
  },
  {
    kind: 'order-confirmed',
    audience: 'customer',
    to: 'synthetic@example.test',
    reference: 'PREVIEW-ORDER',
  },
  {
    kind: 'order-cancelled',
    audience: 'customer',
    to: 'synthetic@example.test',
    reference: 'PREVIEW-ORDER',
  },
  { kind: 'mfa-activated', audience: 'admin', to: 'synthetic@example.test' },
  {
    kind: 'payment-confirmed',
    audience: 'customer',
    to: 'synthetic@example.test',
    reference: 'PREVIEW-ORDER',
    amountKobo: 12345,
  },
  {
    kind: 'delivery-confirmed',
    audience: 'customer',
    to: 'synthetic@example.test',
    reference: 'PREVIEW-ORDER',
  },
  {
    kind: 'settlement',
    audience: 'seller',
    to: 'synthetic@example.test',
    reference: 'PREVIEW-SETTLEMENT',
    amountKobo: 12345,
  },
];
it.each(samples)('renders branded HTML/text for $kind', (input) => {
  env.APP_URL = 'https://shop.example.test';
  const mail = renderMail(input);
  expect(mail.html).toContain('max-width:600px');
  expect(mail.html).toContain('role="presentation"');
  expect(mail.html).toContain(mailBrand.deep);
  expect(mail.html).toContain(mailBrand.primary);
  expect(mail.html).toContain(mailBrand.logoPath);
  expect(mail.text).toContain(mail.subject);
  expect(mail.html).not.toMatch(
    /<script|<link|<iframe|onerror=|tracking-pixel/,
  );
  expect(mail.text).not.toMatch(/<table|<p>/);
});
it('escapes hostile dynamic content without escaping plain text', () => {
  const value = '<img src=x onerror="bad()"> & \'text\'';
  const mail = renderMail({
    kind: 'product-rejected',
    audience: 'seller',
    to: 'synthetic@example.test',
    productName: value,
  });
  expect(mail.html).not.toContain('<img src=x');
  expect(mail.html).toContain('&lt;img');
  expect(mail.html).toContain('&quot;');
  expect(mail.text).toContain(value);
});
it.each([
  'https://user:password@shop.example.test',
  'https://shop.example.test#secret',
  'https://shop.example.test?to=evil',
  'javascript:alert(1)',
  'http://untrusted.example.test',
])('rejects unsafe origin %s', (url) => {
  env.APP_URL = url;
  expect(() => trustedAppUrl('customer')).toThrow('Untrusted');
});
it('uses role-specific trusted origins and fragment tokens without host input', () => {
  Object.assign(env, {
    APP_URL: 'https://shop.example.test/path',
    SELLER_APP_URL: 'https://seller.example.test',
    ADMIN_APP_URL: 'https://admin.example.test',
  });
  expect(trustedAppUrl('customer', '/reset-password', 'preview&x=y')).toBe(
    'https://shop.example.test/reset-password#token=preview%26x%3Dy',
  );
  expect(trustedAppUrl('seller')).toBe('https://seller.example.test/');
  expect(trustedAppUrl('admin')).toBe('https://admin.example.test/');
  expect(() => trustedAppUrl('customer', '//evil.example.test')).toThrow();
});
it('requires HTTPS in production and allows only loopback HTTP for local development', () => {
  env.NODE_ENV = 'production';
  env.APP_URL = 'http://localhost:5173';
  expect(() => trustedAppUrl('customer')).toThrow();
  env.NODE_ENV = 'test';
  expect(trustedAppUrl('customer')).toBe('http://localhost:5173/');
});
it('formats integer kobo and rejects invalid settlement/payment amounts', () => {
  expect(
    renderMail({
      kind: 'payment-confirmed',
      audience: 'customer',
      to: 'synthetic@example.test',
      reference: 'REF',
      amountKobo: 12345,
    }).text,
  ).toContain('NGN 123.45');
  expect(() =>
    renderMail({
      kind: 'settlement',
      audience: 'seller',
      to: 'synthetic@example.test',
      reference: 'REF',
      amountKobo: 1.1,
    }),
  ).toThrow();
});
