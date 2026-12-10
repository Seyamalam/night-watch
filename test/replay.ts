import { readFileSync } from 'node:fs';
import { SessionCoordinator } from '../src/engine';
import { deepEqual } from '../src/util';

const pack = JSON.parse(readFileSync('/tmp/bytecity-pack/extracted/problem_set/Night_Watch_Night_0.json', 'utf8'));
const coordinator = new SessionCoordinator();

function diff(expected: any, actual: any, path = ''): string[] {
  if (deepEqual(expected, actual)) return [];
  if (typeof expected !== 'object' || typeof actual !== 'object' || expected === null || actual === null) {
    return [`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`];
  }
  const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])];
  return keys.flatMap((k) => diff(expected[k], actual[k], path ? `${path}.${k}` : k));
}

async function send(delivery: any) {
  const result = await coordinator.handle(delivery.event);
  return { delivery, result };
}

function check(delivery: any, result: any): string[] {
  return [
    ...(result.status === delivery.status ? [] : [`status: expected ${delivery.status}, got ${result.status}`]),
    ...diff(delivery.body, result.body),
  ];
}

async function main() {
  let failures = 0;
  const deliveries = pack.deliveries;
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
          console.log(`FAIL seq ${item.event.seq}`);
          console.log(problems.slice(0, 20).join('\n'));
          console.log('actual', JSON.stringify(found.result, null, 2));
        } else console.log(`PASS seq ${item.event.seq}`);
      }
      continue;
    }

    const { result } = await send(d);
    done.add(d.event.seq);
    const problems = check(d, result);
    if (problems.length) {
      failures++;
      console.log(`FAIL seq ${d.event.seq}`);
      console.log(problems.slice(0, 20).join('\n'));
      console.log('actual', JSON.stringify(result, null, 2));
    } else console.log(`PASS seq ${d.event.seq}`);
  }
  console.log(failures ? `${failures} failures` : 'all practice deliveries passed');
  process.exit(failures ? 1 : 0);
}

main();
