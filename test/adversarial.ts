import { SessionCoordinator } from '../src/engine';

const customer = {
  id: 'C-1', segment: 'SALARIED', age_band: '26-35', account_age_days: 100,
  last_active_days: 1, avg_monthly_out: 10000, home_geo: 'Dhaka'
};

function ts(minute: number) {
  return `2026-12-10T23:${String(minute).padStart(2, '0')}:00+06:00`;
}

function start(rules: any[] = [], capacity = 1) {
  return {
    session_id: 'T', seq: 1, type: 'SESSION_START', ts: ts(0), received_at: ts(0),
    config: {
      night_start: ts(0), night_end: '2026-12-11T04:00:00+06:00', hold_capacity_per_hour: capacity,
      gap_timeout_ms: 1500,
      accounts: [
        { account_id: 'A-1', customer_id: 'C-1', balance: 1000 },
        { account_id: 'A-2', customer_id: 'C-2', balance: 1000 },
      ],
      rules: { version: 'T', default: { decision: 'APPROVE', reason: 'NONE' }, rules }
    }
  };
}

function transfer(seq: number, minute: number, amount: number, rail = 'NPSB', account = 'A-1') {
  return {
    session_id: 'T', seq, type: 'TRANSFER', ts: ts(minute), received_at: ts(minute), customer,
    account_id: account, amount, rail, device_id: 'D-1', geo: 'Dhaka',
    counterparty: { account_id: rail === 'INTERNAL' ? 'A-2' : 'X-1', bank: 'Other', name: 'Payee', first_seen: null }
  };
}

function verdict(seq: number, minute: number, refSeq: number, value = 'FRAUD') {
  return { session_id: 'T', seq, type: 'ANALYST_VERDICT', ts: ts(minute), received_at: ts(minute), ref_seq: refSeq, verdict: value };
}

function assert(cond: any, label: string) {
  if (!cond) throw new Error(label);
  console.log('PASS', label);
}

async function ledgerConcurrency() {
  const c = new SessionCoordinator();
  await c.handle(start());
  const first = c.handle(transfer(2, 1, 700));
  const second = c.handle(transfer(3, 2, 700));
  const [a, b] = await Promise.all([first, second]);
  assert(a.body.decision === 'APPROVE' && a.body.balance_after === 300, 'concurrent first debit');
  assert(b.body.decision === 'DECLINE' && b.body.reason_codes[0] === 'INSUFFICIENT_FUNDS' && b.body.balance_after === 300, 'insufficient funds after raced debit');
}

async function holdCapacityAndVerdict() {
  const rules = [{ id: 'R-H', priority: 1, enabled: true, text: 'If the amount is 1 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.' }];
  const c = new SessionCoordinator();
  await c.handle(start(rules, 1));
  const h1 = await c.handle(transfer(2, 1, 200));
  const h2 = await c.handle(transfer(3, 2, 300));
  assert(h1.body.decision === 'HOLD' && h1.body.balance_after === 800, 'hold reserves funds');
  assert(h2.body.decision === 'APPROVE' && h2.body.reason_codes[0] === 'HOLD_CAPACITY_EXCEEDED' && h2.body.balance_after === 500, 'hold capacity overflow approves with system reason');
  await c.handle(verdict(4, 3, 2, 'FRAUD'));
  const next = await c.handle(transfer(5, 4, 100));
  assert(next.body.decision === 'APPROVE' && next.body.balance_after === 600, 'fraud verdict releases reserved funds');
}

async function freezePipeline() {
  const rules = [{ id: 'R-F', priority: 1, enabled: true, text: 'If the amount is 1 Taka or more, decline it as an account takeover, freeze the account, and don\'t check any further rules.' }];
  const c = new SessionCoordinator();
  await c.handle(start(rules));
  const first = await c.handle(transfer(2, 1, 200));
  const second = await c.handle(transfer(3, 2, 200));
  assert(first.body.decision === 'DECLINE' && first.body.actions[0]?.type === 'FREEZE', 'freeze action emitted');
  assert(second.body.decision === 'DECLINE' && second.body.reason_codes[0] === 'ACCOUNT_FROZEN' && second.body.matched_rules.length === 0, 'frozen account short-circuits rules');
}

async function internalTransfer() {
  const c = new SessionCoordinator();
  await c.handle(start());
  const x = await c.handle(transfer(2, 1, 400, 'INTERNAL'));
  assert(x.body.decision === 'APPROVE' && x.body.balance_after === 600, 'internal sender debit');
}

async function duplicateAndMismatch() {
  const c = new SessionCoordinator();
  const s = await c.handle(start());
  const again = await c.handle(start());
  assert(again.status === s.status && JSON.stringify(again.body) === JSON.stringify(s.body), 'exact duplicate repeats response');
  const changed = { ...start(), ts: ts(1), received_at: ts(1) };
  const mismatch = await c.handle(changed);
  assert(mismatch.status === 409 && mismatch.body.error === 'PAYLOAD_MISMATCH', 'same seq different payload mismatch');
}

async function validation() {
  const c = new SessionCoordinator();
  const badType = { ...start(), type: 'NOPE' };
  assert((await c.handle(badType)).body.error === 'UNKNOWN_TYPE', 'unknown type validation');
  const good = await c.handle(start());
  assert(good.status === 200, 'valid session start');
  const badAmount = transfer(2, 1, 0);
  assert((await c.handle(badAmount)).body.error === 'INVALID_FIELD', 'non-positive amount validation');
}

async function main() {
  await ledgerConcurrency();
  await holdCapacityAndVerdict();
  await freezePipeline();
  await internalTransfer();
  await duplicateAndMismatch();
  await validation();
  console.log('adversarial tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
