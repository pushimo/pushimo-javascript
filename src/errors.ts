import type { Quota } from './types.js';

export interface PushimoErrorInit {
  code: string;
  status?: number | null;
  details?: Record<string, unknown>;
  requestId?: string | null;
  retryAfter?: number | null;
  quota?: Quota | null;
  cause?: unknown;
}

/** Base class of every error thrown by the SDK. `message` is the API's message: plain English, safe to show. */
export class PushimoError extends Error {
  /** API error code, e.g. `quota_exceeded`, or an SDK code such as `timeout`. */
  readonly code: string;
  /** HTTP status, or null for local and network errors. */
  readonly status: number | null;
  readonly details: Record<string, unknown>;
  readonly requestId: string | null;
  /** Seconds to wait, from Retry-After. */
  readonly retryAfter: number | null;
  readonly quota: Quota | null;

  constructor(message: string, init: PushimoErrorInit) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = new.target.name;
    this.code = init.code;
    this.status = init.status ?? null;
    this.details = init.details ?? {};
    this.requestId = init.requestId ?? null;
    this.retryAfter = init.retryAfter ?? null;
    this.quota = init.quota ?? null;
  }

  /** The field the error is about, when the API or the SDK named one. */
  get field(): string | null {
    const f = this.details.field;
    return typeof f === 'string' ? f : null;
  }
}

/** Invalid client options (raised before any request). */
export class ConfigurationError extends PushimoError {}
/** A parameter is invalid: 400, 413, 422, or rejected locally. */
export class ValidationError extends PushimoError {}
/** 401: the API key is missing, malformed or unknown. */
export class AuthenticationError extends PushimoError {}
/** 403: key revoked, account suspended, or credential not allowed here. */
export class PermissionDeniedError extends PushimoError {}
/** 402: the monthly quota is used up. Not retried. */
export class QuotaExceededError extends PushimoError {}
/** 404 or 405: usually a wrong base URL. */
export class NotFoundError extends PushimoError {}
/** 409: the same request or dedupe key is still being processed. */
export class ConflictError extends PushimoError {}
/** 429: too many requests. */
export class RateLimitError extends PushimoError {}
/** 5xx, or a response the SDK could not read. */
export class ServerError extends PushimoError {}
/** The API could not be reached. */
export class ConnectionError extends PushimoError {}
/** The request timed out. */
export class TimeoutError extends ConnectionError {}

export function errorClassForStatus(status: number): typeof PushimoError {
  if (status === 400 || status === 413 || status === 422) return ValidationError;
  if (status === 401) return AuthenticationError;
  if (status === 402) return QuotaExceededError;
  if (status === 403) return PermissionDeniedError;
  if (status === 404 || status === 405) return NotFoundError;
  if (status === 409) return ConflictError;
  if (status === 429) return RateLimitError;
  if (status >= 500) return ServerError;
  return PushimoError;
}
