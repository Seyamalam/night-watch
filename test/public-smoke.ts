const BASE = process.env.BASE_URL || 'https://night-watch-byte-city.venue-mind.workers.dev';
const run = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const customer = { id: 'C-1', segment: 'SALARIED', age_band: '26-35', account_age_days: 100, last_active_days: 1, avg_monthly_out: 10000, home_geo: 'Dhaka' };
function ts(minute: number, second = 0) {
  return `2026-12-10T23:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}+06:00`;
}
async function decide(event: any) {
  const response = await fetch(`${BASE}/decide`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event),
  });
  return { status: response.status, body: await response.json() as any };
}
function start(session: string, balance = 1000) {
  return { session_id: session, seq: 1, type: 'SESSION_START', ts: ts(0), received_at: ts(0), config: {
    night_start: ts(0), night_end: '2026-12-11T04:00:00+06:00', hold_capacity_per_hour: 1, gap_timeout_ms: 300,
    accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance }],
    rules: { version: 'SMOKE', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] }
  }};
}
function transfer(session: string, seq: number, amount: number) {
  return { session_id: session, seq, type: 'TRANSFER', ts: ts(seq), received_at: ts(seq), customer,
    account_id: 'A-1', amount, rail: 'NPSB', device_id: 'D-1', geo: 'Dhaka',
    counterparty: { account_id: `X-${seq}`, bank: 'B', name: 'N', first_seen: null } };
}
function assert(condition: any, label: string) {
  if (!condition) throw new Error(label);
  console.log('PASS', label);
}
async function main() {
  const health = await fetch(`${BASE}/health`);
  assert(health.status === 200 && ((await health.json()) as any).status === 'ok', 'public health');

  const ordered = `SMOKE-ORDER-${run}`;
  assert((await decide(start(ordered))).status === 200, 'public session start');
  const first = await decide(transfer(ordered, 2, 700));
  const second = await decide(transfer(ordered, 3, 700));
  assert(first.body.decision === 'APPROVE' && first.body.balance_after === 300, 'public approved debit');
  assert(second.body.decision === 'DECLINE' && second.body.reason_codes[0] === 'INSUFFICIENT_FUNDS', 'public insufficient funds');
  const duplicate = await decide(transfer(ordered, 2, 700));
  assert(JSON.stringify(duplicate.body) === JSON.stringify(first.body), 'public exact duplicate');
  const mismatch = await decide({ ...transfer(ordered, 2, 700), amount: 701 });
  assert(mismatch.status === 409 && mismatch.body.error === 'PAYLOAD_MISMATCH', 'public payload mismatch');

  const reverse = `SMOKE-REVERSE-${run}`;
  await decide(start(reverse));
  const seqs = [6, 5, 4, 3, 2];
  const responses = await Promise.all(seqs.map((seq) => decide(transfer(reverse, seq, 100))));
  const bySeq = new Map(seqs.map((seq, i) => [seq, responses[i]]));
  for (let seq = 2; seq <= 6; seq++) {
    const r: any = bySeq.get(seq);
    assert(r.body.decision === 'APPROVE' && r.body.balance_after === 1000 - (seq - 1) * 100, `public reverse seq ${seq}`);
  }
  console.log('public smoke passed');
}
main().catch((error) => { console.error(error); process.exit(1); });
