import { readFileSync } from 'node:fs';
import { deepEqual } from '../src/util';

const baseUrl = process.argv[2] || 'https://night-watch-byte-city.venue-mind.workers.dev';
const pack = JSON.parse(readFileSync('/tmp/bytecity-pack/extracted/problem_set/Night_Watch_Night_0.json', 'utf8'));
const sessionId = `PUB-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function cloneDelivery(d: any) {
  const event = JSON.parse(JSON.stringify(d.event));
  event.session_id = sessionId;
  return { ...d, event };
}

function diff(expected: any, actual: any, path = ''): string[] {
  if (deepEqual(expected, actual)) return [];
  if (typeof expected !== 'object' || typeof actual !== 'object' || expected === null || actual === null) {
    return [`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`];
  }
  const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])];
  return keys.flatMap((k) => diff(expected[k], actual[k], path ? `${path}.${k}` : k));
}

async function send(delivery: any) {
  const started = Date.now();
  const response = await fetch(`${baseUrl}/decide`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(delivery.event),
  });
  const body = await response.json().catch(() => null);
  return { delivery, result: { status: response.status, body }, elapsed: Date.now() - started };
}

function check(delivery: any, result: any): string[] {
  return [
    ...(result.status === delivery.status ? [] : [`status: expected ${delivery.status}, got ${result.status}`]),
    ...diff(delivery.body, result.body),
  ];
}

async function main() {
  let failures = 0;
  const deliveries = pack.deliveries.map(cloneDelivery);
  const done = new Set<number>();
  for (let i = 0; i < deliveries.length; i++) {
    const d = deliveries[i];
    if (done.has(d.event.seq)) continue;
    if (d.wave === 'ooo') {
      const block = d.block ?? 0;
      const group = deliveries.filter((x: any) => x.wave === 'ooo' && (x.block ?? 0) === block);
      const wave = pack.waves[block];
      const order = wave?.order ?? group.map((x: any) => x.event.seq);
      const ordered = order.map((seq: number) => group.find((x: any) => x.event.seq === seq)).filter(Boolean);
      const promises = [];
      for (const item of ordered) {
        promises.push(send(item));
        await new Promise((r) => setTimeout(r, 50));
      }
      const results = await Promise.all(promises);
      for (const item of group) {
        const found = results.find((r) => r.delivery.event.seq === item.event.seq)!;
        const problems = check(item, found.result);
        done.add(item.event.seq);
        if (problems.length) {
          failures++;
          console.log(`FAIL seq ${item.event.seq} (${found.elapsed}ms)`);
          console.log(problems.slice(0, 20).join('\n'));
          console.log('actual', JSON.stringify(found.result, null, 2));
        } else console.log(`PASS seq ${item.event.seq} (${found.elapsed}ms)`);
      }
      continue;
    }
    const { result, elapsed } = await send(d);
    done.add(d.event.seq);
    const problems = check(d, result);
    if (problems.length) {
      failures++;
      console.log(`FAIL seq ${d.event.seq} (${elapsed}ms)`);
      console.log(problems.slice(0, 20).join('\n'));
      console.log('actual', JSON.stringify(result, null, 2));
    } else console.log(`PASS seq ${d.event.seq} (${elapsed}ms)`);
  }
  console.log(failures ? `${failures} failures` : 'all public practice deliveries passed');
  process.exit(failures ? 1 : 0);
}
main();
