import { env } from '@/config/env.js';
import type { Mail } from './mail.schema.js';
import { renderLayout } from './mail.layout.js';
export type Audience = 'customer' | 'seller' | 'admin';
export type NoticeKind =
  | 'welcome'
  | 'password-reset'
  | 'password-changed'
  | 'seller-invitation'
  | 'seller-activated'
  | 'product-approved'
  | 'product-rejected'
  | 'seller-order'
  | 'order-confirmed'
  | 'order-cancelled'
  | 'mfa-activated'
  | 'payment-confirmed'
  | 'delivery-confirmed'
  | 'settlement';
export type TemplateInput = { to: string; audience: Audience } & (
  | { kind: 'password-reset' | 'seller-invitation'; token: string }
  | { kind: 'product-approved' | 'product-rejected'; productName: string }
  | {
      kind: 'order-confirmed' | 'order-cancelled' | 'seller-order';
      reference: string;
    }
  | { kind: 'payment-confirmed'; reference: string; amountKobo: number }
  | { kind: 'delivery-confirmed'; reference: string }
  | { kind: 'settlement'; reference: string; amountKobo: number }
  | {
      kind:
        'welcome' | 'password-changed' | 'seller-activated' | 'mfa-activated';
    }
);
export function trustedAppUrl(audience: Audience, path = '/', token?: string) {
  const root =
    audience === 'seller'
      ? env.SELLER_APP_URL
      : audience === 'admin'
        ? env.ADMIN_APP_URL
        : env.APP_URL;
  const origin = new URL(root);
  if (
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    !['http:', 'https:'].includes(origin.protocol) ||
    (origin.protocol !== 'https:' &&
      (env.NODE_ENV === 'production' ||
        !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)))
  )
    throw new Error('Untrusted email application URL');
  if (!['/', '/reset-password', '/accept-invitation'].includes(path))
    throw new Error('Unsupported email path');
  const url = new URL(path, origin.origin);
  if (token) url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}
function kobo(value: number) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error('Invalid email amount');
  return `NGN ${Math.floor(value / 100).toLocaleString('en-US')}.${String(value % 100).padStart(2, '0')}`;
}
const headings: Record<NoticeKind, string> = {
  welcome: 'Welcome to CADNA MART',
  'password-reset': 'Reset your CADNA Mart password',
  'password-changed': 'Your password was updated',
  'seller-invitation': 'Your CADNA MART seller invitation',
  'seller-activated': 'Your seller account is active',
  'product-approved': 'Your product was approved',
  'product-rejected': 'Your product needs changes',
  'seller-order': 'A new order includes your products',
  'order-confirmed': 'Your order has been received',
  'order-cancelled': 'Your unpaid order was cancelled',
  'mfa-activated': 'Multi-factor authentication is active',
  'payment-confirmed': 'Payment confirmed',
  'delivery-confirmed': 'Delivery confirmed',
  settlement: 'Settlement notification',
};
export function renderMail(input: TemplateInput): Mail {
  const subject = headings[input.kind];
  const lines: string[] = [];
  let action = 'Open CADNA MART';
  let url = trustedAppUrl(input.audience);
  switch (input.kind) {
    case 'welcome':
      lines.push(
        'Your customer account is ready. Thank you for joining CADNA MART.',
      );
      break;
    case 'password-reset':
      lines.push(
        'Use this link within 30 minutes. If you did not request this, ignore this email.',
      );
      action = 'Reset password';
      url = trustedAppUrl(input.audience, '/reset-password', input.token);
      break;
    case 'seller-invitation':
      lines.push(
        'An authorized administrator has invited you to manage a seller account. This invitation expires in 24 hours.',
      );
      action = 'Accept invitation';
      url = trustedAppUrl('seller', '/accept-invitation', input.token);
      break;
    case 'password-changed':
      lines.push(
        'Your password was successfully updated. Previous sessions have been revoked.',
      );
      break;
    case 'seller-activated':
      lines.push(
        'Your seller account is now active. Sign in to review your business.',
      );
      break;
    case 'product-approved':
      lines.push(
        `Product: ${input.productName}`,
        'Your product was approved for publication.',
      );
      break;
    case 'product-rejected':
      lines.push(
        `Product: ${input.productName}`,
        'Your product needs changes. Sign in to review the moderation feedback.',
      );
      break;
    case 'seller-order':
      lines.push(
        `Order reference: ${input.reference}`,
        'This order includes products belonging to your business. Payment may still be pending. Do not dispatch before payment and fulfillment authorization.',
      );
      break;
    case 'order-confirmed':
      lines.push(
        `Order reference: ${input.reference}`,
        'Your order was created successfully. This is not a payment receipt.',
      );
      break;
    case 'order-cancelled':
      lines.push(
        `Order reference: ${input.reference}`,
        'The payment window ended and this unpaid order was cancelled.',
      );
      break;
    case 'mfa-activated':
      lines.push(
        'Multi-factor authentication was successfully enabled for your administrator account.',
      );
      break;
    case 'payment-confirmed':
      lines.push(
        `Order reference: ${input.reference}`,
        `Payment: ${kobo(input.amountKobo)}`,
      );
      break;
    case 'delivery-confirmed':
      lines.push(
        `Order reference: ${input.reference}`,
        'Your order is recorded as delivered.',
      );
      break;
    case 'settlement':
      lines.push(
        `Reference: ${input.reference}`,
        `Amount: ${kobo(input.amountKobo)}`,
      );
      break;
  }
  const security = ['password-changed', 'mfa-activated'].includes(input.kind)
    ? 'If you did not make this change, use the official application to contact support immediately.'
    : 'Keep account links private. CADNA MART will never ask you to email your password or security codes.';
  const status =
    input.kind === 'product-rejected'
      ? 'Action required'
      : [
            'order-cancelled',
            'order-confirmed',
            'seller-order',
            'delivery-confirmed',
          ].includes(input.kind)
        ? 'Order update'
        : ['password-reset', 'password-changed', 'mfa-activated'].includes(
              input.kind,
            )
          ? 'Account security'
          : 'Account update';
  const icon = ['product-rejected', 'order-cancelled'].includes(input.kind)
    ? '&#33;'
    : ['password-reset', 'seller-invitation'].includes(input.kind)
      ? '&#8594;'
      : '&#10003;';
  const html = renderLayout({
    subject,
    lines,
    action,
    url,
    security,
    status,
    icon,
    customerOrigin: trustedAppUrl('customer'),
  });
  return {
    to: input.to,
    subject,
    text: [
      subject,
      ...lines,
      `${action}: ${url}`,
      security,
      'Need help? Use the official application support options.',
      'CADNA MART',
    ].join('\n\n'),
    html,
  };
}
