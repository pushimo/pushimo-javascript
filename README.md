# Pushimo JavaScript and TypeScript SDK

The official JavaScript and TypeScript library for the [Pushimo](https://pushimo.com) API. Send
notifications from your Node.js applications, scripts, serverless functions and servers to your own
connected phones.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/pushimo-javascript-demo-dark.svg">
  <img alt="JavaScript code sends a push through the Pushimo API to your phone" src="assets/pushimo-javascript-demo-light.svg" width="100%">
</picture>
</p>

```ts
import { Pushimo } from 'pushimo';

const pushimo = new Pushimo({ apiKey: process.env.PUSHIMO_API_KEY, source: 'Shop' });
await pushimo.send({ title: 'New order', message: 'Order #1042, €84.00' });
```

## Features

- Sends notifications with every field the API supports: source, title, message, priority, tap URL,
  image, metadata, deduplication key and phone targeting.
- Reads the account, plan, usage and phones behind your API key.
- Written in TypeScript, with types for every parameter, result and error. Works the same from plain JavaScript.
- ESM and CommonJS builds. No runtime dependencies: it uses the platform's `fetch`.
- Safe automatic retries: one `Idempotency-Key` per send, so a retry never sends twice.

## Requirements

- Node.js 20 or later, or another server-side runtime with `fetch` and `crypto.randomUUID`
  (Bun, Deno, Cloudflare Workers).
- A Pushimo account, the Pushimo app on at least one phone, and an API key from the
  [Pushimo dashboard](https://pushimo.com).

The SDK is for server-side code only. It refuses to run in a web page, because an API key in a
browser can be read by anyone.

## Installation

```sh
npm install pushimo
```

## Quick start

```sh
export PUSHIMO_API_KEY=pak_live_…
```

```js
// ESM
import { Pushimo } from 'pushimo';
// CommonJS: const { Pushimo } = require('pushimo');

const pushimo = new Pushimo({ source: 'My app' }); // reads PUSHIMO_API_KEY

const result = await pushimo.send({ title: 'Deployment finished', message: 'v2.4.1 is live' });
console.log(result.id); // ntf_…
```

The notification appears on every phone linked to your account.

## Authentication

The SDK authenticates with an **API key** (`pak_live_…`), sent as `Authorization: Bearer`.

- Create, rotate and revoke keys in the pushimo.com dashboard. A rotated key keeps working for 24 hours.
- Pass `apiKey`, or leave it out and set `PUSHIMO_API_KEY`.
- The key is held in a private field: it does not appear in `console.log`, `util.inspect`,
  `JSON.stringify` or error objects.
- Your **User Key** (`PUSHIMO-…`) only links phones and cannot send. A WordPress **site key**
  (`pwk_live_…`) only works in the Pushimo WordPress plugin. The client refuses both with a
  `ConfigurationError`.

## Sending notifications

```ts
const result = await pushimo.send({
  source: 'Shop', // required here or as the `source` client option
  title: 'New order #1042', // required
  message: 'Maria ordered 3 items\nTotal: €84.00',
  priority: 'high', // 'low' | 'normal' | 'high'
  url: 'https://shop.example.com/admin/orders/1042',
  imageUrl: 'https://shop.example.com/img/1042.png',
  metadata: { orderId: '1042', total: 84 },
  dedupeKey: 'order-1042-created',
  devices: ['dev_01JD3K8Z9Q4W5E6R7T8Y9V0A1D'],
});

result.id; // ntf_…
result.sourceId; // src_…
result.status; // 'queued'
result.deduplicated; // true when dedupeKey matched an earlier send
result.devices; // phones it was queued for
result.quota?.remaining;
result.rateLimit?.remaining;
```

A successful send means Pushimo **accepted and queued** the notification. Delivery to the phones
happens right after, asynchronously. The API does not report per-phone delivery.

### Parameters

| Parameter   | Type                                          | Rules                                                                                                                                                                         |
| ----------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`    | `string`                                      | **Required** (per send or as the `source` client option). 1–100 characters. Groups notifications in the app; created on first use. Free plan: 100 new source names per month. |
| `title`     | `string`                                      | **Required.** 1–250 characters, one line.                                                                                                                                     |
| `message`   | `string`                                      | Up to 4,000 characters. Line breaks are kept.                                                                                                                                 |
| `priority`  | `'low' \| 'normal' \| 'high'`                 | `low` (quiet), `normal` (default), `high` (heads-up alert with its own sound).                                                                                                |
| `url`       | `string`                                      | `http://` or `https://`, up to 2,048 characters. Opened when the notification is tapped.                                                                                      |
| `imageUrl`  | `string`                                      | `https://` only, up to 2,048 characters.                                                                                                                                      |
| `metadata`  | `Record<string, string \| number \| boolean>` | Up to 20 keys of 1–40 characters, values up to 500 characters. Numbers and booleans are sent as strings.                                                                      |
| `dedupeKey` | `string`                                      | Up to 128 characters. The same key within 24 hours returns the original result and sends nothing new.                                                                         |
| `devices`   | `string[]`                                    | Up to 20 phone ids (`dev_…`, from `account()`). Unknown ids are ignored; if none can receive push, every phone receives it.                                                   |

Formatting: `message` may use `<b>`/`<strong>`, `<i>`/`<em>`, `<u>`, `<p>`, `<br>` and `<a href="https://…">`
links (http/https only). Every other tag is removed by the API, and links show only their text in the apps.
The API also keeps a plain-text copy for lock screens. Length limits apply after that cleaning, so they are
checked by the API, not locally.
Lengths count Unicode characters, so emoji and accented letters count as one.

One accepted send counts as one notification against your monthly quota, however many phones
receive it. Rejected and deduplicated sends are not counted.

## Account and usage

```ts
const account = await pushimo.account();

account.account.name;
account.plan.name; // 'API Free'
account.entitlements.usage.notifications;
account.entitlements.limits.notifications;

for (const device of account.devices.list) {
  console.log(device.id, device.name, device.pushEnabled ? 'ready' : 'push off');
}

const usage = await pushimo.usage();
usage.usage.notifications;
usage.periodEnd; // ISO-8601 string
```

`pushEnabled` tells whether a send would reach that phone now. Pushimo does not report whether a
phone is online.

## Configuration

```ts
const pushimo = new Pushimo({
  apiKey: process.env.PUSHIMO_API_KEY,
  source: 'Billing', // default source for every send
  timeout: 10_000, // milliseconds per attempt (default 10000)
  maxRetries: 2, // extra attempts after a retryable failure (default 2, 0 disables)
  appInfo: 'billing/3.2', // appended to the X-Pushimo-Client header
  fetch: customFetch, // optional fetch implementation
});

// Cancel a request and its retries:
await pushimo.send({ title: 'Hi' }, { signal: AbortSignal.timeout(3000) });
```

`baseUrl` exists for local testing only and must be `https://` (or `http://localhost`).

## Error handling

Every error extends `PushimoError`, which carries `message` (the API's message, safe to show),
`code`, `status`, `details`, `field`, `requestId`, `retryAfter` and `quota`.

| Error                   | When                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| `ValidationError`       | A parameter is invalid (checked locally, or HTTP 400, 413, 422). `field` names it.        |
| `AuthenticationError`   | 401: the key is missing, malformed or unknown.                                            |
| `PermissionDeniedError` | 403: key revoked or rotated more than 24 hours ago, account suspended, or wrong key type. |
| `QuotaExceededError`    | 402: monthly quota used up. `details.resets_at` says when it resets.                      |
| `RateLimitError`        | 429 after the automatic retries. `retryAfter` is in seconds.                              |
| `ConflictError`         | 409: the same request or `dedupeKey` is still being processed.                            |
| `NotFoundError`         | 404 or 405, usually a wrong `baseUrl`.                                                    |
| `ServerError`           | 5xx, or a response that could not be read.                                                |
| `ConnectionError`       | Network failure. `TimeoutError` extends it.                                               |
| `ConfigurationError`    | Invalid options, missing key, a User Key or site key, or a browser environment.           |

```ts
import { PushimoError, QuotaExceededError } from 'pushimo';

try {
  await pushimo.send({ title: 'Backup done' });
} catch (err) {
  if (err instanceof QuotaExceededError) {
    // Upgrade, or wait for err.details.resets_at.
  } else if (err instanceof PushimoError) {
    console.error(`Pushimo ${err.code}: ${err.message} (request ${err.requestId})`);
  } else {
    throw err;
  }
}
```

See [`examples/`](examples) for complete scripts.

## Retries and idempotency

- The SDK retries network errors, timeouts, 409, 429, 500, 502, 503 and 504, up to `maxRetries`
  times, with exponential backoff. It waits `Retry-After` when the API sends it, and stops at once
  when that is more than 60 seconds.
- It never retries 400, 401, 402, 403, 404, 405, 413 or 422.
- Every `send()` carries an `Idempotency-Key`, the same one on each retry, so a retry after a timeout
  does not create a second notification or count twice. To reuse your own key, pass
  `pushimo.send(params, { idempotencyKey: '…' })`.
- `dedupeKey` is different: it is your business key (for example `order-1042-created`). Any send with
  the same key in the next 24 hours, from any process, returns the original result with
  `deduplicated: true`.

## Troubleshooting

| Symptom                                                  | Check                                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `ConfigurationError: No API key`                         | Pass `apiKey` or set `PUSHIMO_API_KEY` in the process environment.                |
| `ConfigurationError` with code `unsupported_environment` | The SDK was bundled into browser code. Call it from your server instead.          |
| `AuthenticationError`                                    | Copy the key again from the dashboard. It starts with `pak_live_`.                |
| `PermissionDeniedError` with code `api_key_revoked`      | The key was revoked or rotated more than 24 hours ago. Use the new key.           |
| `ValidationError` on `source` with code `unprocessable`  | The Free plan's 100 new source names per month are used. Use a fixed source name. |
| `devices` is 0 in the result                             | No phone is linked, or none has push enabled. Open the Pushimo app.               |

Include `requestId` when you contact support.

## Compatibility

| SDK | Pushimo API                             | Runtime                                           |
| --- | --------------------------------------- | ------------------------------------------------- |
| 1.x | v1, API 0.10.0 or later (contract v1.9) | Node.js 20, 22, 24; Bun; Deno; Cloudflare Workers |

The SDK follows [Semantic Versioning](https://semver.org/). New optional API fields arrive in minor
releases. Unknown response fields are ignored, so older SDK versions keep working when the API grows.

## Documentation

- Pushimo docs: https://pushimo.com/docs/
- API base URL: `https://api.pushimo.com/v1/`

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately as described in
[SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
