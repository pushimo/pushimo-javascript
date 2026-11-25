// Usage: PUSHIMO_API_KEY=pak_live_… npx tsx examples/account.ts
import { Pushimo } from 'pushimo';

const pushimo = new Pushimo();

const account = await pushimo.account();
const { usage, limits } = account.entitlements;
console.log(`${account.account.name}, ${account.plan.name}: ${usage.notifications} of ${limits.notifications} used.`);

for (const device of account.devices.list) {
  console.log(`- ${device.name} (${device.platform}) ${device.id}${device.pushEnabled ? '' : ' [push off]'}`);
}

// Send only to the first phone that can receive push.
const phone = account.devices.list.find((d) => d.pushEnabled);
if (phone) {
  await pushimo.send({ source: 'Scripts', title: `Only on ${phone.name}`, devices: [phone.id] });
}

const period = await pushimo.usage();
console.log(`Period ends ${period.periodEnd}.`);
