import 'dotenv/config';
import { z } from 'zod';
const databaseUrl = z
  .string()
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.protocol === 'mysql:' && url.pathname.length > 1;
  }, 'Expected a mysql URL with a database name');
function validWebhookSecret(value?: string) {
  if (!value || !/^whsec_[A-Za-z0-9+/]{24,128}={0,2}$/.test(value))
    return false;
  const encoded = value.slice(6);
  const decoded = Buffer.from(encoded, 'base64');
  return (
    decoded.length >= 16 &&
    decoded.toString('base64').replace(/=+$/, '') === encoded.replace(/=+$/, '')
  );
}
export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    ORDER_PAYMENT_WINDOW_MINUTES: z.coerce
      .number()
      .int()
      .min(5)
      .max(1440)
      .default(30),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
    AUTH_ENCRYPTION_KEY: z.string().regex(/^[a-f0-9]{64}$/i),
    APP_URL: z.string().url().default('http://localhost:5173'),
    SELLER_APP_URL: z.string().url().default('http://localhost:5175'),
    ADMIN_APP_URL: z.string().url().default('http://localhost:5174'),
    MAIL_TRANSPORT: z.enum(['file', 'smtp', 'resend']).default('file'),
    RESEND_API_KEY: z.string().optional(),
    RESEND_WEBHOOK_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    RESEND_WEBHOOK_SECRET: z.string().optional(),
    RESEND_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(30000)
      .default(10000),
    MAIL_FROM: z.string().email().default('no-reply@cadna.local'),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    PAYSTACK_SECRET_KEY: z
      .string()
      .regex(/^sk_(test|live)_[a-zA-Z0-9]+$/)
      .optional(),
    PAYSTACK_WEBHOOK_SECRET: z
      .string()
      .regex(/^whsec_[a-zA-Z0-9_-]+$/)
      .optional(),
    PAYSTACK_CALLBACK_URL: z
      .string()
      .url()
      .refine((value) => {
        const url = new URL(value);
        return (
          ['http:', 'https:'].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          !url.hash
        );
      }, 'Expected HTTP callback URL without credentials or fragment')
      .optional(),
    DATABASE_URL: databaseUrl,
    DATABASE_URL_TEST: databaseUrl.optional(),
    CORS_ORIGINS: z
      .string()
      .min(1)
      .transform((value) => value.split(',').map((origin) => origin.trim()))
      .pipe(
        z
          .array(
            z
              .string()
              .url()
              .refine((value) => {
                if (!URL.canParse(value)) return false;
                const url = new URL(value);
                return (
                  ['http:', 'https:'].includes(url.protocol) &&
                  url.origin === value
                );
              }, 'Expected an HTTP origin without a path'),
          )
          .min(1),
      ),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    JSON_BODY_LIMIT: z
      .string()
      .regex(/^\d+(b|kb|mb)$/i)
      .default('100kb'),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  })
  .superRefine((value, ctx) => {
    if (
      value.RESEND_WEBHOOK_ENABLED &&
      !validWebhookSecret(value.RESEND_WEBHOOK_SECRET)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_WEBHOOK_SECRET'],
        message: 'Valid webhook signing secret required',
      });
    if (!!value.PAYSTACK_SECRET_KEY !== !!value.PAYSTACK_CALLBACK_URL)
      ctx.addIssue({
        code: 'custom',
        path: ['PAYSTACK_CALLBACK_URL'],
        message: 'Provide both Paystack API key and callback URL',
      });
    if (value.PAYSTACK_WEBHOOK_SECRET && !value.PAYSTACK_SECRET_KEY)
      ctx.addIssue({
        code: 'custom',
        path: ['PAYSTACK_WEBHOOK_SECRET'],
        message: 'Paystack API key required',
      });
    if (value.NODE_ENV === 'production') {
      if (
        value.PAYSTACK_CALLBACK_URL &&
        !value.PAYSTACK_CALLBACK_URL.startsWith('https://')
      )
        ctx.addIssue({
          code: 'custom',
          path: ['PAYSTACK_CALLBACK_URL'],
          message: 'HTTPS required',
        });
      for (const key of [
        'APP_URL',
        'ADMIN_APP_URL',
        'SELLER_APP_URL',
      ] as const) {
        if (!value[key].startsWith('https://'))
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'HTTPS required',
          });
      }
      if (value.MAIL_TRANSPORT === 'file')
        ctx.addIssue({
          code: 'custom',
          path: ['MAIL_TRANSPORT'],
          message: 'SMTP or Resend required in production',
        });
    }
    if (
      value.MAIL_TRANSPORT === 'resend' &&
      !/^re_[A-Za-z0-9_-]+$/.test(value.RESEND_API_KEY ?? '')
    )
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'Valid Resend key required',
      });
    if (value.MAIL_TRANSPORT === 'smtp' && !value.SMTP_HOST)
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_HOST'],
        message: 'Required for SMTP',
      });
    if (!!value.SMTP_USER !== !!value.SMTP_PASSWORD)
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_PASSWORD'],
        message: 'Provide both SMTP credentials',
      });
    if (value.NODE_ENV === 'test' && !value.DATABASE_URL_TEST)
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL_TEST'],
        message: 'Required in test mode',
      });
  });
export function parseEnv(input: NodeJS.ProcessEnv) {
  const result = envSchema.safeParse(input);
  if (!result.success)
    throw new Error(
      `Invalid environment: ${result.error.issues.map((issue) => issue.path.join('.')).join(', ')}`,
    );
  return result.data;
}
export const env = parseEnv(process.env);
