/** Notification priority. `high` uses a heads-up alert and its own sound; `low` is delivered quietly. */
export type Priority = 'low' | 'normal' | 'high';

/** Parameters of {@link Pushimo.send}. Mirrors the fields of `POST /v1/push`. */
export interface SendParams {
  /** Required here or as the `source` client option. 1–100 characters. Created on first use. */
  source?: string;
  /** Required. 1–250 characters, one line. */
  title: string;
  /** Up to 4,000 characters. Line breaks are kept. */
  message?: string;
  /** Default `normal`. */
  priority?: Priority;
  /** `http://` or `https://`, opened when the notification is tapped. */
  url?: string;
  /** `https://` only. */
  imageUrl?: string;
  /** Up to 20 keys of 1–40 characters. Numbers and booleans are converted to strings. */
  metadata?: Record<string, string | number | boolean>;
  /** Same key within 24 h returns the original result and sends nothing new. Up to 128 characters. */
  dedupeKey?: string;
  /** Up to 20 phone ids (`dev_…`). Only these phones receive the notification. */
  devices?: string[];
}

export interface RequestOptions {
  /** Your own Idempotency-Key. By default a new UUID is used per send and reused on its retries. */
  idempotencyKey?: string;
  /** Aborts the request (and its retries). */
  signal?: AbortSignal;
}

/** Monthly quota. `remaining` can be 0 during a paid plan's grace while sends are still accepted. */
export interface Quota {
  limit: number;
  remaining: number;
  /** ISO-8601 time when the quota resets. */
  reset: string | null;
}

export interface RateLimit {
  limit: number;
  remaining: number;
  /** Unix timestamp (seconds) when the window resets. */
  reset: number;
}

/** The notification was accepted and queued. It does not mean a phone has received it. */
export interface SendResult {
  /** Notification id (`ntf_…`). */
  id: string;
  /** Source id (`src_…`). */
  sourceId: string;
  /** Always `queued`. */
  status: string;
  /** True when `dedupeKey` matched an earlier send: nothing new was sent or counted. */
  deduplicated: boolean;
  /** Phones the notification was queued for (can be 0). */
  devices: number | null;
  quota: Quota | null;
  rateLimit: RateLimit | null;
  requestId: string | null;
}

export interface Entitlements {
  /** e.g. `api_free`, `api_pro`. */
  plan: string;
  /** `active`, `grace`, `canceled` or `expired`. */
  status: string;
  periodStart: string | null;
  periodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  limits: { notifications: number | null; sendRatePerMinute: number | null };
  usage: { notifications: number | null };
}

export interface Usage extends Entitlements {
  requestId: string | null;
}

export interface Device {
  /** Usable in `devices` when sending. */
  id: string;
  name: string;
  /** `android` or `ios`. */
  platform: string;
  model: string | null;
  /** True when a send reaches this phone right now. There is no online status. */
  pushEnabled: boolean;
}

export interface Account {
  account: { id: string; name: string; email: string };
  plan: { key: string; name: string; paid: boolean };
  entitlements: Entitlements;
  /** Up to 50 phones, most recently seen first. */
  devices: { limit: number | null; used: number | null; list: Device[] };
  historyDays: number | null;
  upgradeUrl: string | null;
  requestId: string | null;
}

export interface PushimoOptions {
  /** API key (`pak_live_…`). Defaults to `process.env.PUSHIMO_API_KEY`. */
  apiKey?: string;
  /** Default source for every send. */
  source?: string;
  /** For local testing only. Must be https:// (http:// only for localhost). */
  baseUrl?: string;
  /** Milliseconds for each attempt. Default 10000. */
  timeout?: number;
  /** Extra attempts after a retryable failure. Default 2, 0 disables. */
  maxRetries?: number;
  /** A fetch implementation. Defaults to the global fetch. */
  fetch?: typeof fetch;
  /** Appended to the X-Pushimo-Client header, e.g. `my-app/2.1`. */
  appInfo?: string;
  /** @internal Used by tests to avoid waiting. */
  sleep?: (ms: number) => Promise<void>;
}
