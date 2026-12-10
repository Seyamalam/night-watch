import { SessionCoordinator } from '../src/engine';

const customer = { id: 'C-1', segment: 'SALARIED', age_band: '26-35', account_age_days: 100, last_active_days: 1, avg_monthly_out: 10000, home_geo: 'Dhaka' };
function ts(seq: number) { return `2026-12-10T23:${String(seq).padStart(2, '0')}:00+06:00`; }
function start() {
  return { session_id: 'RUSH', seq: 1, type: 'SESSION_START', ts: ts(0), received_at: ts(0), config: {
    night_start: ts(0), night_end: '2026-12-11T04:00:00+06:00', hold_capacity_per_hour: 2, gap_timeout_ms: 1500,
    accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 1000 }],
    rules: { version: 'T', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] }
  }};
}
function transfer(seq: number) {
  return { session_id: 'RUSH', seq, type: 'TRANSFER', ts: ts(seq), received_at: ts(seq), customer, account_id: 'A-1', amount: 100, rail: 'NPSB', device_id: 'D-1', geo: 'Dhaka', counterparty: { account_id: `X-${seq}`, bank: 'B', name: 'N', first_seen: null } };
}
async function main() {
  const c = new SessionCoordinator();
  await c.handle(start());
  const seqs = Array.from({ length: 30 }, (_, i) => i + 2).reverse();
  const results = await Promise.all(seqs.map((seq) => c.handle(transfer(seq))));
  const bySeq = new Map(results.map((r, i) => [seqs[i], r]));
  for (let seq = 2; seq <= 31; seq++) {
    const r: any = bySeq.get(seq);
    const shouldApprove = seq <= 11;
    if ((shouldApprove && r.body.decision !== 'APPROVE') || (!shouldApprove && r.body.decision !== 'DECLINE')) {
      throw new Error(`seq ${seq}: ${JSON.stringify(r.body)}`);
    }
    if (r.body.balance_after !== (shouldApprove ? 1000 - (seq - 1) * 100 : 0)) {
      throw new Error(`seq ${seq} balance: ${JSON.stringify(r.body)}`);
    }
  }
  console.log('PASS 30-request reverse-order rush preserves ledger order');
}
main().catch((error) => { console.error(error); process.exit(1); });
