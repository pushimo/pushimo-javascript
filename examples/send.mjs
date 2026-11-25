// Usage: PUSHIMO_API_KEY=pak_live_… node examples/send.mjs
import { Pushimo, PushimoError } from 'pushimo';

const pushimo = new Pushimo({ source: 'Shop' }); // reads PUSHIMO_API_KEY

try {
  const result = await pushimo.send({
    title: 'New order #1042',
    message: 'Maria ordered 3 items\nTotal: €84.00',
    priority: 'high',
    url: 'https://shop.example.com/admin/orders/1042',
    metadata: { orderId: '1042', total: 84 },
    // Same key within 24 h: the original result comes back and nothing is sent twice.
    dedupeKey: 'order-1042-created',
  });
  console.log(
    `Queued ${result.id} for ${result.devices ?? 0} phone(s). Quota left: ${result.quota?.remaining ?? 'n/a'}`,
  );
} catch (err) {
  if (err instanceof PushimoError) {
    console.error(`Pushimo error ${err.code} (${err.status ?? '-'}): ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
