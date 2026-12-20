# M12E local synthetic webhook examples

Import `M12E.postman_collection.json` into a local Postman workspace only. Requests guard the destination to HTTP localhost/127.0.0.1. Do not publish the workspace or use a tunnel, Railway URL or live signing secret.

Use a disposable migrated local MySQL database and the usual synthetic application configuration. Enable `RESEND_WEBHOOK_ENABLED=true` only in that local process. The fixture signing secret is `whsec_BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=` (32 bytes of value 7); it is deliberately public synthetic data, never a deployment credential. Set it as that local process's `RESEND_WEBHOOK_SECRET`.

Generate the exact body and fresh signature locally:

```sh
node --import tsx scripts/dev/resend-webhook-fixture.ts email.delivered
```

Copy the four JSON values into the collection's local variables: `webhookBody`, `eventId`, `timestamp`, `signature`. Copy the decoded body string exactly, without JSON quoting it again. The script makes no network request, loads no environment file and prints no signing key. Other supported arguments: `email.sent`, `email.delivery_delayed`, `email.bounced`, `email.complained`, `email.failed`.

POST `/api/v1/webhooks/resend` with `Content-Type: application/json` and the three headers `svix-id`, `svix-timestamp`, `svix-signature`. Send within five minutes. The example message UUID is deliberately unknown unless a synthetic test job has been prepared: 200 means durable receipt, potentially unmatched, not successful email delivery.

Send the duplicate example with exactly the same variable values to expect 200 and one receipt. Send the invalid signature example to expect 401. Changing even one body byte without signing it again produces 401. A validly signed changed body using an existing event ID produces 409. Generate a new event ID for unrelated examples. No real email is sent by this endpoint.

Other responses: 400 malformed/unsupported event; 404 disabled; 405 unsupported method; 413 body over 64 KiB; 415 non-JSON/compressed content; 429 API rate limit; 503 retryable database failure (Retry-After: 30). Browser CORS and existing unrelated route guards remain active. No customer login, CSRF token or browser-write header authenticates the webhook.

Automated local tests exercise actual matching, out-of-order events, transaction faults and early event reconciliation without relying on manual database edits. These examples are prepared only; no manual API requests are part of M12E validation.
