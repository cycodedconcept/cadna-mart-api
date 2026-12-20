import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createResendDeliver,
  MailDeliveryError,
} from '@/lib/mail/resend.transport.js';
import { mailSchema } from '@/lib/mail/mail.schema.js';
import { parseEnv, env } from '@/config/env.js';
import { deliverMail } from '@/modules/auth/auth.mail.js';
import nodemailer from 'nodemailer';
import { mkdir, writeFile } from 'node:fs/promises';
vi.mock('nodemailer', () => ({ default: { createTransport: vi.fn() } }));
vi.mock('node:fs/promises', () => ({ mkdir: vi.fn(), writeFile: vi.fn() }));
const id = 'e494e9ad-8b75-48bd-bc55-008048e78e28';
const mail = {
  to: 'recipient@example.test',
  subject: 'Reset',
  text: 'private-token',
};
const config = {
  apiKey: 're_fixtureOnly',
  from: 'sender@example.test',
  timeoutMs: 1000,
};
const ok = () => new Response(JSON.stringify({ id }), { status: 200 });
const original = { ...env };
afterEach(() => {
  Object.assign(env, original);
  vi.useRealTimers();
  vi.clearAllMocks();
});
const input = {
  NODE_ENV: 'production',
  AUTH_ENCRYPTION_KEY: '1'.repeat(64),
  APP_URL: 'https://customer.example.test',
  ADMIN_APP_URL: 'https://admin.example.test',
  SELLER_APP_URL: 'https://seller.example.test',
  DATABASE_URL: 'mysql://local:synthetic@localhost/mail_test',
  CORS_ORIGINS: 'https://customer.example.test',
  MAIL_TRANSPORT: 'resend',
  RESEND_API_KEY: 're_fixtureOnly',
};
describe('Resend transport', () => {
  it('formats text/HTML, trusted HTTPS, sender and stable logical job key; accepts only once per call', async () => {
    const http = vi.fn<typeof fetch>().mockImplementation(async () => ok());
    const deliver = createResendDeliver(config, http);
    await deliver(mail, id);
    await deliver(mail, id);
    await deliver(
      { ...mail, html: '<p>Reset</p>' },
      'a03de9a1-bc98-43fb-a5ac-ce4045a99a4f',
    );
    expect(http).toHaveBeenCalledTimes(3);
    const [url, request] = http.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(request).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer re_fixtureOnly',
        'Content-Type': 'application/json',
        'Idempotency-Key': `cadna-mail/${id}`,
      },
    });
    expect(JSON.parse(request!.body as string)).toEqual({
      from: config.from,
      ...mail,
    });
    expect(JSON.parse(http.mock.calls[2]![1]!.body as string).html).toBe(
      '<p>Reset</p>',
    );
    expect(http.mock.calls[1]![1]!.headers).toEqual(request!.headers);
    expect(http.mock.calls[1]![1]!.body).toBe(request!.body);
  });
  it.each([
    [401, 'permanent'],
    [403, 'permanent'],
    [400, 'permanent'],
    [422, 'permanent'],
    [429, 'retryable'],
    [500, 'ambiguous'],
    [503, 'ambiguous'],
  ])(
    'classifies HTTP %s without exposing rejection body',
    async (status, outcome) => {
      const http = vi.fn<typeof fetch>().mockResolvedValue(
        new Response('secret-key private-token private-address', {
          status: Number(status),
        }),
      );
      const error = await createResendDeliver(config, http)(mail, id).catch(
        (e) => e,
      );
      expect(error).toBeInstanceOf(MailDeliveryError);
      expect(error.outcome).toBe(outcome);
      expect(JSON.stringify(error)).not.toMatch(
        /secret-key|private-token|private-address|re_fixtureOnly/,
      );
      expect(error.message).toBe('Email submission failed');
      expect(http).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    ['concurrent_idempotent_requests', 'retryable'],
    ['invalid_idempotent_request', 'permanent'],
  ])('classifies idempotency conflict %s', async (name, outcome) => {
    const http = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ name, message: 'secret' }), {
        status: 409,
      }),
    );
    await expect(
      createResendDeliver(config, http)(mail, id),
    ).rejects.toMatchObject({ outcome, code: 'MAIL_IDEMPOTENCY_CONFLICT' });
  });
  it('sanitizes network exceptions without retry', async () => {
    const http = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error('Bearer secret private-token'));
    await expect(
      createResendDeliver(config, http)(mail, id),
    ).rejects.toMatchObject({
      outcome: 'ambiguous',
      code: 'MAIL_SUBMISSION_UNCONFIRMED',
      message: 'Email submission failed',
    });
    expect(http).toHaveBeenCalledTimes(1);
  });
  it.each([
    'not-json',
    '{}',
    '{"id":123}',
    '{"id":"not-a-uuid"}',
    'x'.repeat(17000),
  ])('rejects malformed or oversized acceptance %#', async (body) => {
    const http = vi.fn<typeof fetch>().mockResolvedValue(new Response(body));
    await expect(
      createResendDeliver(config, http)(mail, id),
    ).rejects.toMatchObject({ outcome: 'ambiguous' });
  });
  it.each(['headers', 'body'])(
    'enforces deadline while waiting for %s',
    async (phase) => {
      vi.useFakeTimers();
      const http = vi
        .fn<typeof fetch>()
        .mockImplementation(async () =>
          phase === 'headers'
            ? await new Promise<Response>(() => {})
            : new Response(new ReadableStream({ start() {} })),
        );
      const promise = createResendDeliver(config, http)(mail, id);
      const assertion = expect(promise).rejects.toMatchObject({
        code: 'MAIL_TIMEOUT',
        outcome: 'ambiguous',
      });
      await vi.advanceTimersByTimeAsync(1000);
      await assertion;
      expect(http.mock.calls[0]![1]!.signal!.aborted).toBe(true);
      expect(http).toHaveBeenCalledTimes(1);
    },
  );
  it('rejects unsafe payloads and job IDs before network access', async () => {
    const http = vi.fn<typeof fetch>();
    const deliver = createResendDeliver(config, http);
    for (const message of [
      { ...mail, to: 'bad' },
      { ...mail, subject: 'x\r\nBcc: attacker' },
      { ...mail, text: 'x'.repeat(100001) },
    ])
      await expect(deliver(message, id)).rejects.toMatchObject({
        outcome: 'permanent',
      });
    await expect(deliver(mail, '../bad')).rejects.toMatchObject({
      code: 'MAIL_PAYLOAD_INVALID',
    });
    expect(http).not.toHaveBeenCalled();
  });
  it('retains the existing text payload contract with optional HTML', () => {
    expect(mailSchema.parse(mail)).toEqual(mail);
    expect(
      mailSchema.parse({ ...mail, html: '<p>text</p>' }).html,
    ).toBeDefined();
  });
});
describe('configuration and selection', () => {
  it('accepts production resend with bounded timeout', () => {
    expect(parseEnv(input).RESEND_TIMEOUT_MS).toBe(10000);
  });
  it.each(['', 'bad', 're_', 're_bad\nsecret'])(
    'rejects invalid key without exposing it',
    (key) => {
      expect(() => parseEnv({ ...input, RESEND_API_KEY: key })).toThrow(
        'RESEND_API_KEY',
      );
    },
  );
  it('rejects missing key and invalid direct adapter configuration', () => {
    expect(() => parseEnv({ ...input, RESEND_API_KEY: undefined })).toThrow(
      'RESEND_API_KEY',
    );
    expect(() => createResendDeliver({ ...config, apiKey: '' })).toThrow(
      'Email submission failed',
    );
  });
  it.each(['0', '999', '30001', '1.5', 'NaN'])(
    'rejects timeout %s',
    (timeout) => {
      expect(() => parseEnv({ ...input, RESEND_TIMEOUT_MS: timeout })).toThrow(
        'RESEND_TIMEOUT_MS',
      );
    },
  );
  it('preserves SMTP/file configuration and production file prohibition', () => {
    expect(
      parseEnv({
        ...input,
        MAIL_TRANSPORT: 'smtp',
        SMTP_HOST: 'localhost',
        RESEND_API_KEY: undefined,
      }).MAIL_TRANSPORT,
    ).toBe('smtp');
    expect(
      parseEnv({
        ...input,
        NODE_ENV: 'development',
        MAIL_TRANSPORT: 'file',
        RESEND_API_KEY: undefined,
      }).MAIL_TRANSPORT,
    ).toBe('file');
    expect(() => parseEnv({ ...input, MAIL_TRANSPORT: 'file' })).toThrow(
      'MAIL_TRANSPORT',
    );
    expect(() => parseEnv({ ...input, MAIL_TRANSPORT: 'smtp' })).toThrow(
      'SMTP_HOST',
    );
  });
  it('selects Resend through existing Deliver interface', async () => {
    Object.assign(env, {
      MAIL_TRANSPORT: 'resend',
      RESEND_API_KEY: config.apiKey,
    });
    vi.mocked(fetch).mockResolvedValueOnce(ok());
    await deliverMail(mail, id);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
  });
  it('preserves private file output without HTTP/SMTP', async () => {
    env.MAIL_TRANSPORT = 'file';
    await deliverMail(mail, id);
    expect(mkdir).toHaveBeenCalledWith(expect.stringContaining('.local-mail'), {
      recursive: true,
      mode: 0o700,
    });
    expect(writeFile).toHaveBeenCalledWith(
      expect.stringContaining(`${id}.json`),
      JSON.stringify(mail, null, 2),
      { mode: 0o600 },
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    'preserves SMTP TLS=%s and closes the transport',
    async (secure) => {
      const sendMail = vi.fn().mockResolvedValue({});
      const close = vi.fn();
      vi.mocked(nodemailer.createTransport).mockReturnValue({
        sendMail,
        close,
      } as unknown as ReturnType<typeof nodemailer.createTransport>);
      Object.assign(env, {
        MAIL_TRANSPORT: 'smtp',
        SMTP_HOST: 'localhost',
        SMTP_SECURE: secure,
      });
      await deliverMail(mail, id);
      expect(nodemailer.createTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          secure,
          requireTLS: !secure,
          connectionTimeout: 10000,
          socketTimeout: 15000,
          logger: false,
          debug: false,
        }),
      );
      expect(sendMail).toHaveBeenCalledWith({
        ...mail,
        from: env.MAIL_FROM,
        messageId: `<${id}@cadna.local>`,
      });
      expect(close).toHaveBeenCalledOnce();
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});

describe('M12D provider retry metadata', () => {
  it.each([
    ['120', 120000],
    ['0', 0],
    ['-1', undefined],
    ['not-a-delay', undefined],
    ['999999999999999999999', undefined],
  ])('validates Retry-After %s', async (header, expected) => {
    const http = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ name: 'rate_limit_exceeded', message: 'sensitive' }),
          { status: 429, headers: { 'retry-after': header! } },
        ),
      );
    const error = await createResendDeliver(config, http)(mail, id).catch(
      (e) => e,
    );
    expect(error).toMatchObject({
      code: 'MAIL_RATE_LIMITED',
      outcome: 'retryable',
    });
    expect(error.retryAfterMs).toBe(expected);
    expect(error.message).not.toContain('sensitive');
  });
  it.each(['daily_quota_exceeded', 'monthly_quota_exceeded'])(
    'classifies %s for operator pause',
    async (name) => {
      const http = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(JSON.stringify({ name }), { status: 429 }),
        );
      await expect(
        createResendDeliver(config, http)(mail, id),
      ).rejects.toMatchObject({
        code: 'MAIL_PROVIDER_QUOTA',
        outcome: 'permanent',
      });
    },
  );
  it('returns acceptance metadata without claiming delivery', async () => {
    await expect(
      createResendDeliver(
        config,
        vi.fn<typeof fetch>().mockResolvedValue(ok()),
      )(mail, id),
    ).resolves.toEqual({ provider: 'resend', messageId: id });
  });
});
