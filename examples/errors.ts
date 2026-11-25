import {
  AuthenticationError,
  ConnectionError,
  PermissionDeniedError,
  Pushimo,
  PushimoError,
  QuotaExceededError,
  RateLimitError,
  ValidationError,
} from 'pushimo';

const pushimo = new Pushimo({ source: 'Backups', timeout: 5_000, maxRetries: 3 });

try {
  await pushimo.send({ title: 'Backup done', message: '3.2 GB in 4 min', priority: 'low' });
} catch (err) {
  if (err instanceof ValidationError) console.error(`Invalid ${err.field}: ${err.message}`);
  else if (err instanceof QuotaExceededError) console.error(`Quota reached, resets at ${err.details.resets_at}`);
  else if (err instanceof RateLimitError) console.error(`Rate limited, retry in ${err.retryAfter} s`);
  else if (err instanceof AuthenticationError || err instanceof PermissionDeniedError)
    console.error(`Check your API key: ${err.message}`);
  else if (err instanceof ConnectionError) console.error(`Pushimo unreachable: ${err.message}`);
  else if (err instanceof PushimoError) console.error(`Pushimo ${err.code}: ${err.message} (request ${err.requestId})`);
  else throw err;
}
