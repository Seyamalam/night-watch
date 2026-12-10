import { SessionCoordinator } from '../src/engine';

const customer = {
  id: 'C-1', segment: 'SALARIED', age_band: '26-35', account_age_days: 100,
  last_active_days: 1, avg_monthly_out: 10000, home_geo: 'Dhaka'
};
const ruleset = { version: 'T', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] };
function ts(minute: number, second = 0) {
  return `2026-12-10T23:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}+06:00`;
}
function start(gap = 300) {
  return {
    session_id: 'T', seq: 1, type: 'SESSION_START', ts: ts(0), received_at: ts(0),
    config: { night_start: ts(0), night_end: '2026-12-11T04:00:00+06:00', hold_capacity_per_hour: 1, gap_timeout_ms: gap, accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 1000 }], rules: ruleset }
  };
}
function login(seq: number) {
  return { session_id: 'T', seq, type: 'LOGIN', ts: ts(seq), received_at: ts(seq), customer, device_id: 'D-1', geo: 'Dhaka', success: true };
}
function assert(cond: any, label: string) {
  if (!cond) throw new Error(label);
  console.log('PASS', label);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function missingArrivesInTime() {
  const c = new SessionCoordinator();
  await c.handle(start());
  const resolution: number[] = [];
  const p3 = c.handle(login(3)).then((r) => { resolution.push(3); return r; });
  await sleep(80);
  let settled = false;
  void p3.then(() => { settled = true; });
  await sleep(0);
  assert(!settled, 'future event is buffered behind a missing seq');
  const p2 = c.handle(login(2)).then((r) => { resolution.push(2); return r; });
  const [r2, r3] = await Promise.all([p2, p3]);
  assert(r2.status === 200 && r3.status === 200 && resolution.join(',') === '2,3', 'late missing seq restores seq order');
}

async function droppedEventBecomesStale() {
  const c = new SessionCoordinator();
  await c.handle(start());
  const r3 = await c.handle(login(3));
  assert(r3.status === 200, 'buffered future event is processed after gap timeout');
  const stale = await c.handle(login(2));
  assert(stale.status === 409 && stale.body.error === 'STALE_SEQ', 'dropped seq becomes stale after gap timeout');
}

async function pendingDuplicates() {
  const c = new SessionCoordinator();
  await c.handle(start());
  const first = c.handle(login(3));
  const duplicate = c.handle(login(3));
  const changed = { ...login(3), device_id: 'D-2' };
  const mismatch = await c.handle(changed);
  assert(mismatch.status === 409 && mismatch.body.error === 'PAYLOAD_MISMATCH', 'changed pending payload is mismatch');
  await c.handle(login(2));
  const [a, b] = await Promise.all([first, duplicate]);
  assert(a.status === 200 && b.status === 200 && JSON.stringify(a.body) === JSON.stringify(b.body), 'pending duplicate waits for same response');
}

async function invalidOrderingDoesNotConsumeSeq() {
  const c = new SessionCoordinator();
  await c.handle(start());
  const good2 = await c.handle(login(2));
  assert(good2.status === 200, 'ordered baseline event accepted');
  const bad3 = { ...login(3), ts: ts(1), received_at: ts(1) };
  const rejected = await c.handle(bad3);
  assert(rejected.status === 400 && rejected.body.error === 'INVALID_FIELD', 'non-increasing timestamp rejected');
  const replacement = await c.handle(login(3));
  assert(replacement.status === 200, 'valid replacement uses same seq after invalid rejection');
}

async function main() {
  await missingArrivesInTime();
  await droppedEventBecomesStale();
  await pendingDuplicates();
  await invalidOrderingDoesNotConsumeSeq();
  console.log('sequencing tests passed');
}
main().catch((error) => { console.error(error); process.exit(1); });
