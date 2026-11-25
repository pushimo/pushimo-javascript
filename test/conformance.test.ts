// Runs the shared fixtures (spec/fixtures/cases.json, CONFORMANCE.md) through a mock fetch.
import { readFileSync } from 'node:fs';
import { describe, expect, it, beforeEach } from 'vitest';
import { Pushimo, PushimoError } from '../src/index.js';
import type { PushimoOptions, SendParams } from '../src/index.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/cases.json', import.meta.url), 'utf8')) as Json;
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const camel = (s: string): string => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const snake = (s: string): string => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Converts SDK results (camelCase) to the fixtures' canonical snake_case. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [snake(k), canonical(x)]));
  }
  return v;
}

function partial(expected: unknown, actual: unknown, path: string): void {
  if (Array.isArray(expected)) {
    expect(Array.isArray(actual), path).toBe(true);
    expect((actual as unknown[]).length, path).toBe(expected.length);
    expected.forEach((e, i) => partial(e, (actual as unknown[])[i], `${path}[${i}]`));
  } else if (expected !== null && typeof expected === 'object') {
    expect(actual, path).toBeTypeOf('object');
    for (const [k, e] of Object.entries(expected)) partial(e, (actual as Json | null)?.[k] ?? null, `${path}.${k}`);
  } else {
    expect(actual ?? null, path).toEqual(expected);
  }
}

interface Recorded {
  url: string;
  init: RequestInit;
}

function mockFetch(responses: Json[], calls: Recorded[]): typeof fetch {
  const queue = [...responses];
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = queue.shift();
    if (!next) throw new Error('mock: no response left');
    if (next.transport === 'network_error') throw new TypeError('fetch failed');
    if (next.transport === 'timeout') {
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    const body = next.raw_body ?? JSON.stringify(next.body);
    return new Response(body, { status: next.status, headers: next.headers ?? {} });
  }) as typeof fetch;
}

describe('conformance', () => {
  beforeEach(() => {
    delete process.env.PUSHIMO_API_KEY;
  });

  for (const c of fixtures.cases as Json[]) {
    it(c.name, async () => {
      const calls: Recorded[] = [];
      const sleeps: number[] = [];
      const cc: Json = c.client ?? {};
      const options: PushimoOptions = {
        apiKey: 'api_key' in cc ? cc.api_key : fixtures.api_key,
        fetch: mockFetch(c.responses ?? [], calls),
        sleep: async (ms) => {
          sleeps.push(ms / 1000);
        },
        timeout: 50,
      };
      if ('source' in cc) options.source = cc.source;
      if ('base_url' in cc) options.baseUrl = cc.base_url;
      if ('max_retries' in cc) options.maxRetries = cc.max_retries;

      let result: unknown = null;
      let error: unknown = null;
      try {
        const client = new Pushimo(options);
        if (c.operation === 'send') {
          const params = Object.fromEntries(Object.entries(c.params as Json).map(([k, v]) => [camel(k), v]));
          const opts = c.options ? { idempotencyKey: c.options.idempotency_key as string } : {};
          result = await client.send(params as SendParams, opts);
        } else if (c.operation === 'account') {
          result = await client.account();
        } else if (c.operation === 'usage') {
          result = await client.usage();
        }
      } catch (e) {
        error = e;
      }

      if (c.expect_error) {
        expect(error, 'expected an error').toBeInstanceOf(PushimoError);
        const e = error as PushimoError;
        partial(
          c.expect_error,
          {
            type: e.constructor.name,
            code: e.code,
            http_status: e.status,
            field: e.field,
            retry_after: e.retryAfter,
            request_id: e.requestId,
            message: e.message,
            quota: canonical(e.quota),
          },
          'error',
        );
      } else {
        expect(error).toBeNull();
      }
      if (c.expect_result) partial(c.expect_result, canonical(result), 'result');
      if (c.expect_attempts !== undefined) expect(calls.length, 'attempts').toBe(c.expect_attempts);
      if (c.expect_sleeps) expect(sleeps, 'sleeps').toEqual(c.expect_sleeps);

      const exp: Json = c.expect_request ?? {};
      for (const call of calls) {
        const headers = new Headers(call.init.headers);
        if (exp.method) expect(call.init.method).toBe(exp.method);
        if (exp.path) {
          expect(new URL(call.url).pathname).toBe(exp.path);
          expect(call.url.startsWith('https://api.pushimo.com/')).toBe(true);
        }
        if (exp.url) expect(call.url).toBe(exp.url);
        for (const [name, value] of Object.entries((exp.headers ?? {}) as Record<string, string>)) {
          const actual = headers.get(name);
          if (value === '{{uuid}}') expect(actual).toMatch(UUID4);
          else if (value === '{{client}}') expect(actual).toMatch(/^pushimo-node\/\d+\.\d+\.\d+/);
          else expect(actual, name).toBe(value);
        }
        for (const name of (exp.headers_absent ?? []) as string[]) expect(headers.has(name), name).toBe(false);
        if ('body' in exp) expect(JSON.parse(call.init.body as string)).toEqual(exp.body);
        expect(call.init.redirect).toBe('manual');
      }
      if (c.expect_same_idempotency_key) {
        const keys = new Set(calls.map((x) => new Headers(x.init.headers).get('idempotency-key')));
        expect(keys.size).toBe(1);
      }
    });
  }
});
