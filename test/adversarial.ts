import { SessionCoordinator } from '../src/engine';

const customer = {
  id: 'C-1', segment: 'SALARIED', age_band: '26-35', account_age_days: 100,
  last_active_days: 1, avg_monthly_out: 10000, home_geo: 'Dhaka'
};
const customer2 = { ...customer, id: 'C-2' };

function ts(minute: number, second = 0) {
  return `2026-12-10T23:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}+06:00`;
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

async function internalLegitCapture() {
  const rules = [{ id: 'R-H', priority: 1, enabled: true, text: 'If the amount is 1 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.' }];
  const c = new SessionCoordinator();
  await c.handle(start(rules));
  const held = await c.handle(transfer(2, 1, 200, 'INTERNAL'));
  assert(held.body.decision === 'HOLD' && held.body.balance_after === 800, 'internal hold reserves sender only');
  const salaryBefore = await c.handle({
    session_id: 'T', seq: 3, type: 'SALARY_CREDIT', ts: ts(2), received_at: ts(2), customer: customer2,
    account_id: 'A-2', amount: 10, source: 'EMPLOYER'
  });
  assert(salaryBefore.body.balance_after === 1010, 'held internal transfer does not credit receiver yet');
  await c.handle(verdict(4, 3, 2, 'LEGIT'));
  const salaryAfter = await c.handle({
    session_id: 'T', seq: 5, type: 'SALARY_CREDIT', ts: ts(4), received_at: ts(4), customer: customer2,
    account_id: 'A-2', amount: 10, source: 'EMPLOYER'
  });
  assert(salaryAfter.body.balance_after === 1220, 'legit verdict captures internal receiver credit');
}

async function confirmedFraudPayee() {
  const rules = [{ id: 'R-CF', priority: 1, enabled: true, text: 'When the bank analysts have confirmed this payee as a fraudster, decline it as mule activity, and keep checking the rest.' }];
  const c = new SessionCoordinator();
  await c.handle(start(rules));
  const first = await c.handle(transfer(2, 1, 100));
  assert(first.body.decision === 'APPROVE', 'payee is not confirmed fraud initially');
  await c.handle(verdict(3, 2, 2, 'FRAUD'));
  const second = await c.handle(transfer(4, 3, 100));
  assert(second.body.decision === 'DECLINE' && second.body.matched_rules[0] === 'R-CF', 'fraud verdict marks future transfers to payee');
}

async function validationMatrix() {
  async function expectError(mutate: (event: any) => any, code: string, label: string) {
    const c = new SessionCoordinator();
    await c.handle(start());
    const event = mutate(transfer(2, 1, 100));
    const result = await c.handle(event);
    assert(result.status === 400 && result.body.error === code, label);
  }

  await expectError((e) => ({ ...e, amount: 10.5 }), 'INVALID_FIELD', 'fractional amount invalid');
  await expectError((e) => ({ ...e, rail: 'BAD' }), 'INVALID_FIELD', 'unknown rail invalid');
  await expectError((e) => ({ ...e, account_id: 'A-9' }), 'UNKNOWN_ACCOUNT', 'unknown source account');
  await expectError((e) => ({ ...e, rail: 'INTERNAL' }), 'UNKNOWN_ACCOUNT', 'unknown internal receiver');
  await expectError((e) => ({ ...e, rail: 'INTERNAL', counterparty: { ...e.counterparty, account_id: 'A-1' } }), 'INVALID_FIELD', 'internal transfer to self invalid');
  await expectError((e) => ({ ...e, ts: '2026-02-30T23:00:00+06:00', received_at: '2026-02-30T23:00:00+06:00' }), 'INVALID_FIELD', 'impossible calendar timestamp invalid');
  await expectError((e) => ({ ...e, received_at: ts(0, 59) }), 'INVALID_FIELD', 'received_at before ts invalid');
  await expectError((e) => ({ ...e, memo: 7 }), 'INVALID_FIELD', 'non-string memo invalid');
  await expectError((e) => ({ ...e, customer: { ...e.customer, segment: 'BAD' } }), 'INVALID_FIELD', 'unknown customer segment invalid');
  await expectError((e) => ({ ...e, customer: { ...e.customer, id: 'C-2' } }), 'INVALID_FIELD', 'account ownership mismatch invalid');
  await expectError((e) => ({ ...e, counterparty: { ...e.counterparty, first_seen: '2026-12-11' } }), 'INVALID_FIELD', 'future first_seen invalid');

  const badConfig = start();
  badConfig.config.night_end = badConfig.config.night_start;
  const badStartResult = await new SessionCoordinator().handle(badConfig);
  assert(badStartResult.status === 400 && badStartResult.body.error === 'INVALID_FIELD', 'empty night window invalid');

  const unknownCustomerLogin = {
    session_id: 'T', seq: 2, type: 'LOGIN', ts: ts(1), received_at: ts(1),
    customer: { ...customer, id: 'C-999' }, device_id: 'D-1', geo: 'Dhaka', success: true,
  };
  const unknownCustomerCoordinator = new SessionCoordinator();
  await unknownCustomerCoordinator.handle(start());
  const unknownCustomerResult = await unknownCustomerCoordinator.handle(unknownCustomerLogin);
  assert(unknownCustomerResult.status === 400 && unknownCustomerResult.body.error === 'INVALID_FIELD', 'unknown customer invalid');

  const c = new SessionCoordinator();
  await c.handle(start());
  const futureVerdict = verdict(2, 1, 2, 'FRAUD');
  const result = await c.handle(futureVerdict);
  assert(result.status === 200 && result.body.decision === 'ACK', 'future verdict is accepted with no money effect');
}



async function inFlightDuplicate() {
  const slowAi = { run: async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
    return { response: JSON.stringify({ when: { fact: 'unknown.concept', op: 'eq', value: true }, then: { decision: 'APPROVE', reason: 'NONE', freeze: false }, stop: false }) };
  }};
  const c = new SessionCoordinator(slowAi);
  await c.handle(start());
  const update = {
    session_id: 'T', seq: 2, type: 'RULES_UPDATE', ts: ts(1), received_at: ts(1),
    rules: { version: 'V2', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [{ id: 'R-U', priority: 1, enabled: true, text: 'If the moon phase is bright, approve it with no fraud reason, and keep checking the rest.' }] },
  };
  const firstPromise = c.handle(update);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const duplicatePromise = c.handle(update);
  const mismatchPromise = c.handle({ ...update, rules: { ...update.rules, version: 'OTHER' } });
  const [first, duplicate, mismatch] = await Promise.all([firstPromise, duplicatePromise, mismatchPromise]);
  assert(first.status === 200 && duplicate.status === 200 && JSON.stringify(first.body) === JSON.stringify(duplicate.body), 'in-flight duplicate repeats compilation response');
  assert(mismatch.status === 409 && mismatch.body.error === 'PAYLOAD_MISMATCH', 'in-flight changed payload mismatch');
}

async function rulesUpdateAndDisabledFacts() {
  const initialRules = [{ id: 'R-A', priority: 1, enabled: true, text: 'If the amount is 100000 Taka or more, decline it as card testing, and keep checking the rest.' }];
  const c = new SessionCoordinator();
  await c.handle(start(initialRules));
  await c.handle(transfer(2, 1, 100));
  const update = {
    session_id: 'T', seq: 3, type: 'RULES_UPDATE', ts: ts(2), received_at: ts(2),
    rules: { version: 'T2', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [
      { id: 'R-OFF', priority: 1, enabled: false, text: 'If the amount is 1 Taka or more, decline it as card testing, and keep checking the rest.' },
      { id: 'R-ON', priority: 2, enabled: true, text: 'If the number of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the same account in the 10 minutes before this one is 1 or more, decline it as mule activity, and keep checking the rest.' },
    ] }
  };
  const ack = await c.handle(update);
  assert(ack.status === 200 && ack.body.decision === 'ACK', 'rules update ack');
  const hit = await c.handle(transfer(4, 3, 100));
  assert(hit.body.decision === 'DECLINE' && hit.body.matched_rules.join(',') === 'R-ON', 'updated rules use prior history');
  assert(!('event.amount' in (hit.body.facts || {})), 'facts omit event fields');
  assert(hit.body.facts?.['f.out_count_10m'] === 1, 'enabled rule feature fact reported');
}

async function enabledRuleFactsIncludeBuiltins() {
  const rules = [{ id: 'R-B', priority: 1, enabled: true, text: 'If the available balance is 1 Taka or more, approve it with no fraud reason, and keep checking the rest.' }];
  const c = new SessionCoordinator();
  await c.handle(start(rules));
  const r = await c.handle(transfer(2, 1, 100));
  assert(r.body.facts?.['account.balance'] === 1000, 'built-in fact reported');
}

async function clarifiedMultiMatchAndDuplicate() {
  const rules = [
    { id: 'R-H', priority: 1, enabled: true, text: 'If the amount is 1 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.' },
    { id: 'R-D', priority: 2, enabled: true, text: 'If the amount is 1 Taka or more, decline it as an account takeover, and keep checking the rest.' },
    { id: 'R-A', priority: 3, enabled: true, text: 'If the amount is 1 Taka or more, approve it with no fraud reason, and keep checking the rest.' },
  ];
  const c = new SessionCoordinator();
  await c.handle(start(rules, 10));
  const event = transfer(2, 1, 100);
  const first = await c.handle(event);
  assert(first.body.decision === 'DECLINE', 'strictest matched decision wins');
  assert(JSON.stringify(first.body.reason_codes) === JSON.stringify(['ACCOUNT_TAKEOVER']), 'reasons only from winning decision and NONE filtered');
  assert(JSON.stringify(first.body.matched_rules) === JSON.stringify(['R-H', 'R-D', 'R-A']), 'matched rules stay in evaluation order');
  const duplicate = { ...event, received_at: ts(1, 10) };
  const repeated = await c.handle(duplicate);
  assert(repeated.status === 200 && JSON.stringify(repeated.body) === JSON.stringify(first.body), 'duplicate may differ only in received_at');
}

async function main() {
  await ledgerConcurrency();
  await holdCapacityAndVerdict();
  await freezePipeline();
  await internalTransfer();
  await duplicateAndMismatch();
  await internalLegitCapture();
  await confirmedFraudPayee();
  await validation();
  await validationMatrix();
  await inFlightDuplicate();
  await rulesUpdateAndDisabledFacts();
  await enabledRuleFactsIncludeBuiltins();
  await clarifiedMultiMatchAndDuplicate();
  console.log('adversarial tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
