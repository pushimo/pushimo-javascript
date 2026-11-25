import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ConnectionError, Pushimo, TimeoutError, PushimoError } from '../src/index.js';

const KEY = 'pak_live_0123456789abcdefghijABCDEFGHIJ01';
const ok = () =>
  new Response(JSON.stringify({ data: { id: 'ntf_x', source_id: 'src_x', status: 'queued', deduplicated: false } }), {
    status: 202,
  });

afterEach(() => {
  delete process.env.PUSHIMO_API_KEY;
});

describe('client', () => {
  it('reads the key from PUSHIMO_API_KEY', async () => {
    process.env.PUSHIMO_API_KEY = KEY;
    let auth = '';
    const client = new Pushimo({
      source: 'Env',
      fetch: (async (_u: unknown, init: RequestInit) => {
        auth = new Headers(init.headers).get('authorization') ?? '';
        return ok();
      }) as typeof fetch,
    });
    await client.send({ title: 'Hi' });
    expect(auth).toBe(`Bearer ${KEY}`);
  });

  it('never exposes the key in inspect, JSON or errors', async () => {
    const client = new Pushimo({
      apiKey: KEY,
      source: 'S',
      maxRetries: 0,
      fetch: (async () =>
        new Response(
          JSON.stringify({ error: { code: 'invalid_api_key', message: 'API key missing or not recognised.' } }),
          {
            status: 401,
          },
        )) as typeof fetch,
    });
    expect(inspect(client, { showHidden: true, depth: 5 })).not.toContain(KEY);
    expect(JSON.stringify(client)).not.toContain(KEY);
    const err = await client.send({ title: 'Hi' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PushimoError);
    expect(inspect(err, { depth: 5 })).not.toContain(KEY);
  });

  it('uses a new Idempotency-Key per send and appends appInfo', async () => {
    const seen: Headers[] = [];
    const client = new Pushimo({
      apiKey: KEY,
      source: 'S',
      appInfo: 'my-app/2.1',
      fetch: (async (_u: unknown, init: RequestInit) => {
        seen.push(new Headers(init.headers));
        return ok();
      }) as typeof fetch,
    });
    await client.send({ title: 'A' });
    await client.send({ title: 'B' });
    expect(seen[0]?.get('idempotency-key')).not.toBe(seen[1]?.get('idempotency-key'));
    expect(seen[0]?.get('x-pushimo-client')).toMatch(/^pushimo-node\/\d+\.\d+\.\d+ my-app\/2\.1$/);
  });

  it('stops when the caller aborts', async () => {
    const controller = new AbortController();
    const client = new Pushimo({
      apiKey: KEY,
      source: 'S',
      fetch: ((_u: unknown, init: RequestInit) =>
        new Promise((_, reject) =>
          init.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        )) as typeof fetch,
    });
    const p = client.send({ title: 'Hi' }, { signal: controller.signal });
    controller.abort();
    await expect(p).rejects.toThrow('aborted');
  });

  it('rejects a lone surrogate before sending', async () => {
    const client = new Pushimo({ apiKey: KEY, source: 'S', fetch: (async () => ok()) as typeof fetch });
    await expect(client.send({ title: 'bad \uD800' })).rejects.toMatchObject({
      code: 'validation_failed',
      field: 'title',
    });
  });
});

describe('real HTTP (local server, no real API)', () => {
  let server: Server;
  let base = '';
  let last: { headers: Record<string, unknown>; body: string } = { headers: {}, body: '' };

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString('utf8')));
      req.on('end', () => {
        last = { headers: req.headers, body };
        if (req.url?.startsWith('/slow/')) return void setTimeout(() => res.end('{}'), 2000);
        if (req.url?.startsWith('/redirect/')) {
          res.writeHead(302, { Location: 'http://127.0.0.1:1/' });
          return void res.end();
        }
        res.writeHead(202, {
          'Content-Type': 'application/json',
          'X-Pushimo-Quota-Limit': '1000',
          'X-Pushimo-Quota-Remaining': '999',
          'X-Pushimo-Quota-Reset': '2026-12-01T00:00:00.000Z',
        });
        res.end(
          JSON.stringify({
            data: { id: 'ntf_local', source_id: 'src_local', status: 'queued', deduplicated: false, devices: 1 },
            meta: { request_id: 'req_local' },
          }),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it('sends UTF-8 JSON with the expected headers', async () => {
    const client = new Pushimo({ apiKey: KEY, source: 'Local', baseUrl: `${base}/v1` });
    const r = await client.send({ title: 'Café ✅', message: 'two\nlines' });
    expect(r).toMatchObject({ id: 'ntf_local', devices: 1, requestId: 'req_local', quota: { remaining: 999 } });
    expect(last.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(last.headers['content-type']).toBe('application/json');
    expect(JSON.parse(last.body)).toEqual({ source: 'Local', title: 'Café ✅', message: 'two\nlines' });
  });

  it('times out', async () => {
    const client = new Pushimo({ apiKey: KEY, baseUrl: `${base}/slow/v1/`, timeout: 200, maxRetries: 0 });
    await expect(client.usage()).rejects.toBeInstanceOf(TimeoutError);
  });

  it('does not follow redirects', async () => {
    const client = new Pushimo({ apiKey: KEY, baseUrl: `${base}/redirect/v1/`, maxRetries: 0 });
    await expect(client.usage()).rejects.toMatchObject({ status: 302, code: 'http_302' });
  });

  it('reports connection failures', async () => {
    const client = new Pushimo({ apiKey: KEY, baseUrl: 'http://127.0.0.1:1/v1/', maxRetries: 0 });
    await expect(client.usage()).rejects.toBeInstanceOf(ConnectionError);
  });
});
