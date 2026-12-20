import pino from 'pino';
import { env } from '@/config/env.js';
export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["svix-signature"]',
      'req.headers["svix-id"]',
      'req.headers["svix-timestamp"]',
      'RESEND_WEBHOOK_SECRET',
      'res.headers["set-cookie"]',
      'password',
      'token',
    ],
    censor: '[REDACTED]',
  },
});
