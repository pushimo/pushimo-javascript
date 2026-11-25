import { ValidationError } from './errors.js';
import type { SendParams } from './types.js';

const FIELDS: Record<string, string> = {
  source: 'source',
  title: 'title',
  message: 'message',
  priority: 'priority',
  url: 'url',
  imageUrl: 'image_url',
  metadata: 'metadata',
  dedupeKey: 'dedupe_key',
  devices: 'devices',
};
const DEVICE_ID = /^dev_[0-9A-HJKMNP-TV-Z]{26}$/;
const PRIORITIES = new Set(['low', 'normal', 'high']);

function fail(field: string, message: string): ValidationError {
  return new ValidationError(message, { code: 'validation_failed', details: { field } });
}

/** Unicode code points, as the API counts them. */
function length(s: string): number {
  return [...s].length;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string') throw fail(field, `${field} must be a string.`);
  if (!isWellFormed(value)) {
    throw fail(field, `${field} must be valid Unicode text.`);
  }
  return value;
}

function isWellFormed(s: string): boolean {
  try {
    encodeURIComponent(s);
    return true;
  } catch {
    return false;
  }
}

function url(value: unknown, field: string, httpsOnly: boolean): string {
  const v = text(value, field);
  let ok = false;
  try {
    const u = new URL(v);
    ok =
      (httpsOnly ? u.protocol === 'https:' : u.protocol === 'https:' || u.protocol === 'http:') &&
      u.hostname !== '' &&
      !/\s/.test(v);
  } catch {
    ok = false;
  }
  if (!ok)
    throw fail(field, httpsOnly ? `${field} must be an https:// URL.` : `${field} must be an http:// or https:// URL.`);
  return v;
}

/** Builds the JSON body of POST /v1/push (CONFORMANCE.md §4). Length limits are left to the API. */
export function sendBody(params: SendParams, defaultSource: string | undefined): Record<string, unknown> {
  if (params === null || typeof params !== 'object') throw fail('params', 'send() needs an object of parameters.');
  for (const key of Object.keys(params)) {
    if (!(key in FIELDS)) throw fail(key, `Unknown parameter: ${key}.`);
  }
  const p = params as unknown as Record<string, unknown>;
  const body: Record<string, unknown> = {};

  const source = p.source ?? defaultSource;
  if (typeof source !== 'string' || source.trim() === '') {
    throw fail('source', 'source is required: pass it to send() or set the `source` client option.');
  }
  body.source = text(source, 'source');
  if (typeof p.title !== 'string' || p.title.trim() === '') throw fail('title', 'title is required.');
  body.title = text(p.title, 'title');
  if (p.message != null) body.message = text(p.message, 'message');
  if (p.priority != null) {
    if (typeof p.priority !== 'string' || !PRIORITIES.has(p.priority))
      throw fail('priority', 'priority must be one of: low, normal, high.');
    body.priority = p.priority;
  }
  if (p.url != null) body.url = url(p.url, 'url', false);
  if (p.imageUrl != null) body.image_url = url(p.imageUrl, 'image_url', true);
  if (p.metadata != null) body.metadata = metadata(p.metadata);
  if (p.dedupeKey != null) {
    const k = text(p.dedupeKey, 'dedupe_key');
    if (length(k) < 1 || length(k) > 128) throw fail('dedupe_key', 'dedupe_key must be between 1 and 128 characters.');
    body.dedupe_key = k;
  }
  if (p.devices != null) {
    const d = p.devices;
    if (!Array.isArray(d) || d.length > 20)
      throw fail('devices', 'devices must be a list of at most 20 device ids (dev_…).');
    for (const id of d) {
      if (typeof id !== 'string' || !DEVICE_ID.test(id))
        throw fail('devices', 'devices must contain device ids like dev_01H….');
    }
    body.devices = [...d];
  }
  return body;
}

function metadata(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw fail('metadata', 'metadata must be an object of strings.');
  }
  const entries = Object.entries(value);
  if (entries.length > 20) throw fail('metadata', 'metadata can have at most 20 keys.');
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (length(k) < 1 || length(k) > 40) throw fail('metadata', 'metadata keys must be 1 to 40 characters.');
    if (typeof v === 'boolean') out[k] = v ? 'true' : 'false';
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = String(v);
    else if (typeof v === 'string') out[k] = text(v, 'metadata');
    else throw fail('metadata', `metadata.${k} must be a string.`);
  }
  return out;
}
