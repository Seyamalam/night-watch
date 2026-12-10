import { computeFact } from '../src/features';

function ts(minute: number, second = 0) {
  return `2026-12-10T23:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}+06:00`;
}
const customer = { id: 'C-1', segment: 'SALARIED', age_band: '26-35', account_age_days: 10, last_active_days: 1, avg_monthly_out: 1000, home_geo: 'Dhaka' };
const otherCustomer = { ...customer, id: 'C-2' };
function transfer(seq: number, minute: number, amount: number, account = 'A-1', cust = customer, payee = 'X-1', second = 0) {
  return { seq, type: 'TRANSFER', ts: ts(minute, second), customer: cust, account_id: account, amount, device_id: 'D-1', geo: 'Dhaka', counterparty: { account_id: payee, first_seen: null } };
}
function login(seq: number, minute: number, success: boolean, cust = customer, device = 'D-1', second = 0) {
  return { seq, type: 'LOGIN', ts: ts(minute, second), customer: cust, device_id: device, success };
}
function card(seq: number, minute: number, amount: number, cardId = 'CARD-1', second = 0) {
  return { seq, type: 'CARD_TXN', ts: ts(minute, second), customer, account_id: 'A-1', amount, card_id: cardId };
}
function cash(seq: number, minute: number, amount: number, account = 'A-1', agent = 'AG-1', cust = customer, second = 0) {
  return { seq, type: 'MFS_CASHOUT', ts: ts(minute, second), customer: cust, account_id: account, amount, agent_id: agent, device_id: 'D-1' };
}
function state(history: any[]) {
  return { history, confirmedFraud: new Set<string>(), availableBalance: () => 777 };
}
function assertEqual(actual: any, expected: any, label: string) {
  if (actual !== expected) throw new Error(`${label}: expected ${expected}, got ${actual}`);
  console.log('PASS', label);
}

const current = transfer(99, 30, 200);

// Window boundaries are inclusive and key filtering is exact.
{
  const h = [transfer(1, 20, 100), transfer(2, 10, 100), transfer(3, 25, 100, 'A-2')];
  assertEqual(computeFact('f.out_count_10m', current, state(h)), 1, 'out_count window includes exact boundary');
}
// Current event counts only for the include-current features.
{
  const h = [transfer(1, 29, 100)];
  assertEqual(computeFact('f.out_sum_30m_inc', current, state(h)), 300, 'out_sum_30m_inc includes current amount');
  assertEqual(computeFact('f.out_sum_30m', current, state(h)), 100, 'out_sum_30m excludes current amount');
}
// Distinct sender features include or exclude current according to the table.
{
  const h = [transfer(1, 29, 100, 'A-2', otherCustomer, 'X-9'), transfer(2, 28, 100, 'A-3', customer, 'X-9')];
  const cp = transfer(3, 30, 100, 'A-1', customer, 'X-9');
  assertEqual(computeFact('f.senders_15m', cp, state(h)), 3, 'senders_15m counts current sender');
  assertEqual(computeFact('f.payers_60m', cp, state(h)), 2, 'payers_60m excludes current sender');
}
// Login amounts are skipped in the mixed transfer/login sum.
{
  const h = [transfer(1, 29, 100), login(2, 28, true)];
  assertEqual(computeFact('f.cust_amt_60m', current, state(h)), 100, 'cust_amt skips events without amount');
}
// Failed/success login filters and same-customer keys.
{
  const h = [login(1, 28, false), login(2, 27, false, otherCustomer), login(3, 26, true)];
  assertEqual(computeFact('f.failed_logins_45m', current, state(h)), 1, 'failed login count filters customer and success');
  assertEqual(computeFact('f.mins_since_fail', current, state(h)), 2, 'minutes since failed login');
  assertEqual(computeFact('f.mins_since_login', current, state(h)), 4, 'minutes since successful login');
}
// Card windows and max values.
{
  const h = [card(1, 20, 100), card(2, 25, 300), card(3, 29, 200, 'CARD-2')];
  assertEqual(computeFact('f.card_count_10m', card(4, 30, 50), state(h)), 2, 'card count filters same card');
  assertEqual(computeFact('f.card_max_30m', card(4, 30, 50), state(h)), 300, 'card max excludes current and other cards');
  assertEqual(computeFact('f.card_max_120m', card(4, 30, 500), state(h)), 500, 'card max 120 includes current');
}
// Distinct agents count includes current and uses account key.
{
  const h = [cash(1, 25, 100, 'A-1', 'AG-1'), cash(2, 24, 100, 'A-1', 'AG-2'), cash(3, 23, 100, 'A-2', 'AG-3')];
  assertEqual(computeFact('f.agents_90m', cash(4, 30, 100, 'A-1', 'AG-2'), state(h)), 2, 'agents distinct values include current once');
}
// Latest strings and reset method.
{
  const memoTransfer = { ...transfer(1, 20, 100), memo: 'first' };
  const noMemo = transfer(2, 25, 100);
  assertEqual(computeFact('f.last_memo', current, state([memoTransfer, noMemo])), undefined, 'last memo missing when latest transfer has none');
  const reset = { seq: 3, type: 'PASSWORD_RESET', ts: ts(26), customer, method: 'SMS_OTP' };
  assertEqual(computeFact('f.last_reset_method', current, state([reset])), 'SMS_OTP', 'latest reset method');
}
// Built-ins.
{
  assertEqual(computeFact('account.balance', current, state([])), 777, 'account balance built-in');
  assertEqual(computeFact('txn.hour', current, state([])), 23, 'Dhaka transaction hour');
  assertEqual(computeFact('txn.geo_is_home', current, state([])), true, 'home geo comparison');
  assertEqual(computeFact('txn.amount_pct_of_monthly_avg', current, state([])), 20, 'monthly average percentage');
  const oldPayee = transfer(1, 30, 100, 'A-1', customer, 'X-1');
  oldPayee.counterparty.first_seen = '2026-12-01';
  assertEqual(computeFact('counterparty.first_seen_days', oldPayee, state([])), 9, 'first seen calendar days');
}
// Beneficiary minutes use latest matching add for the same customer/payee.
{
  const add1 = { type: 'BENEFICIARY_ADD', ts: ts(10), customer, beneficiary: { account_id: 'X-1' } };
  const add2 = { type: 'BENEFICIARY_ADD', ts: ts(20), customer, beneficiary: { account_id: 'X-1' } };
  assertEqual(computeFact('counterparty.mins_since_beneficiary_add', current, state([add1, add2])), 10, 'minutes since beneficiary add');
}
console.log('feature tests passed');
