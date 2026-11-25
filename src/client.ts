import {
  ConfigurationError,
  ConnectionError,
  PushimoError,
  ServerError,
  TimeoutError,
  errorClassForStatus,
} from './errors.js';
import type {
  Account,
  Device,
  Entitlements,
  PushimoOptions,
  Quota,
  RateLimit,
  RequestOptions,
  SendParams,
  SendResult,
  Usage,
} from './types.js';
import { sendBody } from './validate.js';
import { VERSION } from './version.js';

export const DEFAULT_BASE_URL = 'https://api.pushimo.com/v1/';
const MAX_RETRY_AFTER = 60;
const RETRY_STATUSES = new Set([409, 429, 500, 502, 503, 504]);

type Json = Record<string, unknown>;

interface Reply {
  data: Json;
  headers: Headers;
  requestId: string | null;
}

/**
 * Pushimo API client. Server-side only: Node.js 20+, Bun, Deno, Cloudflare Workers.
 *
 * ```ts
 * const pushimo = new Pushimo({ apiKey: process.env.PUSHIMO_API_KEY, source: 'Shop' });
 * await pushimo.send({ title: 'New order', message: 'Order #1042' });
 * ```
 */
export class Pushimo {
  static readonly VERSION = VERSION;

  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #source: string | undefined;
  readonly #timeout: number;
  readonly #maxRetries: number;
  readonly #client: string;
  readonly #fetch: typeof fetch;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(options: PushimoOptions = {}) {
    if (typeof window !== 'undefined' && typeof (globalThis as { document?: unknown }).document !== 'undefined') {
      throw new ConfigurationError(
        'The Pushimo SDK runs on servers only. An API key in a web page can be read by anyone.',
        { code: 'unsupported_environment' },
      );
    }
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    const key = options.apiKey?.trim() || env?.PUSHIMO_API_KEY?.trim() || '';
    if (key === '') {
      throw new ConfigurationError('No API key. Pass your Pushimo API key (pak_live_…) or set PUSHIMO_API_KEY.', {
        code: 'missing_api_key',
      });
    }
    if (/^PUSHIMO-/i.test(key)) {
      throw new ConfigurationError(
        'This is a User Key: it only links phones. Use an API key (pak_live_…) from your Pushimo dashboard.',
        { code: 'unsupported_credential' },
      );
    }
    if (key.startsWith('pwk_')) {
      throw new ConfigurationError(
        'This is a WordPress site key: it only works in the Pushimo WordPress plugin. Use an API key (pak_live_…).',
        { code: 'unsupported_credential' },
      );
    }
    if (key.startsWith('pat_') || key.startsWith('prt_')) {
      throw new ConfigurationError('App tokens cannot send notifications. Use an API key (pak_live_…).', {
        code: 'unsupported_credential',
      });
    }
    this.#apiKey = key;

    const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    let parsed: URL | null = null;
    try {
      parsed = new URL(baseUrl);
    } catch {
      parsed = null;
    }
    const local = parsed !== null && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    if (!parsed || !(parsed.protocol === 'https:' || (parsed.protocol === 'http:' && local))) {
      throw new ConfigurationError('baseUrl must be an https:// URL (http:// is allowed only for localhost).', {
        code: 'invalid_base_url',
      });
    }
    this.#baseUrl = baseUrl.replace(/\/+$/, '') + '/';

    const timeout = options.timeout ?? 10_000;
    if (!Number.isFinite(timeout) || timeout <= 0) {
      throw new ConfigurationError('timeout must be a positive number of milliseconds.', { code: 'invalid_option' });
    }
    const maxRetries = options.maxRetries ?? 2;
    if (!Number.isInteger(maxRetries) || maxRetries < 0) {
      throw new ConfigurationError('maxRetries must be an integer of 0 or more.', { code: 'invalid_option' });
    }
    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') {
      throw new ConfigurationError('No fetch implementation found. Use Node.js 20 or later, or pass `fetch`.', {
        code: 'invalid_option',
      });
    }

    this.#source = options.source;
    this.#timeout = timeout;
    this.#maxRetries = maxRetries;
    this.#client = `pushimo-node/${VERSION}${options.appInfo ? ` ${options.appInfo}` : ''}`;
    this.#fetch = fetchImpl;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /**
   * Sends a notification to the account's phones (`POST /v1/push`).
   * The result means the notification was accepted and queued, not that a phone received it.
   */
  async send(params: SendParams, options: RequestOptions = {}): Promise<SendResult> {
    const body = sendBody(params, this.#source);
    const idempotencyKey = options.idempotencyKey ?? crypto.randomUUID();
    const reply = await this.#request('POST', 'push', JSON.stringify(body), idempotencyKey, options.signal);
    const d = reply.data;
    return {
      id: str(d.id) ?? '',
      sourceId: str(d.source_id) ?? '',
      status: str(d.status) ?? 'queued',
      deduplicated: d.deduplicated === true,
      devices: int(d.devices),
      quota: quotaFrom(reply.headers),
      rateLimit: rateLimitFrom(reply.headers),
      requestId: reply.requestId,
    };
  }

  /** The account behind the API key: name, API plan, usage and phones (`GET /v1/account`). */
  async account(options: Pick<RequestOptions, 'signal'> = {}): Promise<Account> {
    const { data: d, requestId } = await this.#request('GET', 'account', undefined, undefined, options.signal);
    const account = obj(d.account);
    const plan = obj(d.plan);
    const devices = obj(d.devices);
    const list = Array.isArray(devices.list) ? devices.list : [];
    return {
      account: { id: str(account.id) ?? '', name: str(account.name) ?? '', email: str(account.email) ?? '' },
      plan: { key: str(plan.key) ?? '', name: str(plan.name) ?? '', paid: plan.paid === true },
      entitlements: entitlements(obj(d.entitlements)),
      devices: {
        limit: int(devices.limit),
        used: int(devices.used),
        list: list.map((x): Device => {
          const o = obj(x);
          return {
            id: str(o.id) ?? '',
            name: str(o.name) ?? '',
            platform: str(o.platform) ?? '',
            model: str(o.model),
            pushEnabled: o.push_enabled === true,
          };
        }),
      },
      historyDays: int(d.history_days),
      upgradeUrl: str(d.upgrade_url),
      requestId,
    };
  }

  /** Plan period, limits and usage of the API product (`GET /v1/usage`). */
  async usage(options: Pick<RequestOptions, 'signal'> = {}): Promise<Usage> {
    const { data, requestId } = await this.#request('GET', 'usage', undefined, undefined, options.signal);
    return { ...entitlements(data), requestId };
  }

  toJSON(): Record<string, unknown> {
    return { baseUrl: this.#baseUrl, source: this.#source ?? null };
  }

  async #request(
    method: 'GET' | 'POST',
    path: string,
    body: string | undefined,
    idempotencyKey: string | undefined,
    signal: AbortSignal | undefined,
  ): Promise<Reply> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#apiKey}`,
      Accept: 'application/json',
      'X-Pushimo-Client': this.#client,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey;

    for (let attempt = 1; ; attempt++) {
      try {
        return await this.#attempt(method, this.#baseUrl + path, headers, body, signal);
      } catch (e) {
        if (!(e instanceof PushimoError)) throw e;
        const wait = this.#retryDelay(e, attempt);
        if (wait === null || signal?.aborted) throw e;
        await this.#sleep(wait);
      }
    }
  }

  async #attempt(
    method: string,
    url: string,
    headers: Record<string, string>,
    body: string | undefined,
    signal: AbortSignal | undefined,
  ): Promise<Reply> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.#timeout);
    const onAbort = (): void => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    let response: Response;
    let text: string;
    try {
      if (signal?.aborted) throw signal.reason;
      response = await this.#fetch(url, { method, headers, body, signal: controller.signal, redirect: 'manual' });
      text = await response.text();
    } catch (e) {
      if (signal?.aborted && !timedOut) throw e;
      if (timedOut) {
        throw new TimeoutError('Pushimo did not answer in time. Check your connection and try again.', {
          code: 'timeout',
          cause: e,
        });
      }
      throw new ConnectionError('Could not reach Pushimo. Check your connection and try again.', {
        code: 'connection_error',
        cause: e,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }

    let json: Json | null = null;
    try {
      const parsed: unknown = text === '' ? null : JSON.parse(text);
      json = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Json) : null;
    } catch {
      json = null;
    }
    const requestId = str(obj(json?.meta).request_id) ?? response.headers.get('x-request-id');

    if (response.status < 200 || response.status >= 300) {
      throw errorFrom(response, json, requestId);
    }
    const data = json?.data;
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new ServerError('Pushimo sent a response the SDK could not read.', {
        code: 'invalid_response',
        status: response.status,
        requestId,
      });
    }
    return { data: data as Json, headers: response.headers, requestId };
  }

  /** Milliseconds to wait before the next attempt, or null when the error must be thrown (CONFORMANCE.md §7). */
  #retryDelay(e: PushimoError, attempt: number): number | null {
    if (attempt > this.#maxRetries) return null;
    const retryable = e instanceof ConnectionError || (e.status !== null && RETRY_STATUSES.has(e.status));
    if (!retryable) return null;
    if (e.retryAfter !== null) return e.retryAfter > MAX_RETRY_AFTER ? null : e.retryAfter * 1000;
    const base = Math.min(8, 0.5 * 2 ** (attempt - 1));
    return Math.round(base * (0.75 + Math.random() * 0.5) * 1000);
  }
}

function errorFrom(response: Response, json: Json | null, requestId: string | null): PushimoError {
  const status = response.status;
  const error = obj(json?.error);
  const code = str(error.code) ?? `http_${status}`;
  const message =
    str(error.message) ??
    (status >= 500
      ? `Pushimo is having a problem right now (HTTP ${status}). Please try again in a minute.`
      : `The request failed with HTTP ${status}.`);
  const details = obj(error.details);
  const header = response.headers.get('retry-after');
  const retryAfter = header !== null && /^\d+$/.test(header.trim()) ? Number(header) : int(details.retry_after);
  const ErrorClass = errorClassForStatus(status);
  return new ErrorClass(message, { code, status, details, requestId, retryAfter, quota: quotaFrom(response.headers) });
}

function entitlements(d: Json): Entitlements {
  const limits = obj(d.limits);
  const usage = obj(d.usage);
  return {
    plan: str(d.plan) ?? '',
    status: str(d.status) ?? '',
    periodStart: str(d.period_start),
    periodEnd: str(d.period_end),
    cancelAtPeriodEnd: d.cancel_at_period_end === true,
    limits: { notifications: int(limits.notifications), sendRatePerMinute: int(limits.send_rate_per_minute) },
    usage: { notifications: int(usage.notifications) },
  };
}

function quotaFrom(h: Headers): Quota | null {
  const limit = h.get('x-pushimo-quota-limit');
  const remaining = h.get('x-pushimo-quota-remaining');
  if (limit === null || remaining === null) return null;
  return { limit: Number(limit), remaining: Number(remaining), reset: h.get('x-pushimo-quota-reset') };
}

function rateLimitFrom(h: Headers): RateLimit | null {
  const limit = h.get('x-ratelimit-limit');
  const remaining = h.get('x-ratelimit-remaining');
  const reset = h.get('x-ratelimit-reset');
  if (limit === null || remaining === null || reset === null) return null;
  return { limit: Number(limit), remaining: Number(remaining), reset: Number(reset) };
}

function obj(v: unknown): Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
}

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function int(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) ? v : null;
}
