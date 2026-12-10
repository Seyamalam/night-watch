import { compileRuleText } from '../src/compiler';

function assertDeep(actual: any, expected: any, label: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
  console.log('PASS', label);
}
function when(text: string) {
  const compiled = compileRuleText(text);
  if (!compiled) throw new Error(`did not compile: ${text}`);
  return compiled.when;
}

assertDeep(
  when('If the amount is 100 Taka or more, decline it as card testing, and keep checking the rest.'),
  { fact: 'event.amount', op: 'gte', value: 100 },
  'amount comparison'
);
assertDeep(
  when('If it is not the case that both the amount is 100 Taka or more and the customer is elderly, decline it as card testing, and keep checking the rest.'),
  { not: { all: [
    { fact: 'event.amount', op: 'gte', value: 100 },
    { fact: 'event.customer.segment', op: 'eq', value: 'ELDERLY' },
  ] } },
  'group negation'
);
assertDeep(
  when('If the merchant country is one of these: "BD", "IN", decline it as card testing, and keep checking the rest.'),
  { fact: 'event.merchant.country', op: 'in', value: ['BD', 'IN'] },
  'enum list'
);
assertDeep(
  when('If the memo contains any of these, ignoring case: "cash", "urgent", decline it as mule activity, and keep checking the rest.'),
  { fact: 'event.memo', op: 'contains_any', value: ['cash', 'urgent'] },
  'memo substring list'
);
assertDeep(
  when('If the number of transfers or MFS cash-outs on the same device whose amount is at least 10000 Taka in the 60 minutes before this event is 2 or more, decline it as an account takeover, and keep checking the rest.'),
  { fact: 'f.dev_big_60m', op: 'gte', value: 2 },
  'amount-filtered device feature'
);
assertDeep(
  when('If the number of card payments of at most 100 Taka on the same card in the 10 minutes before this event is 2 or more, decline it as card testing, and keep checking the rest.'),
  { fact: 'f.small_card_10m', op: 'gte', value: 2 },
  'small card feature'
);
assertDeep(
  when('If the number of transfers, MFS cash-outs, card payments or bill payments from the same account in the 60 minutes before this event is 2 or more, hold it for the analysts as mule activity, and keep checking the rest.'),
  { fact: 'f.out_cnt_60m', op: 'gte', value: 2 },
  'outgoing payment count feature'
);
assertDeep(
  when('If the number of different sender accounts among transfers to the same payee account in the 60 minutes before this one, counting this payment too, is 2 or more, hold it for the analysts as mule activity, and keep checking the rest.'),
  { fact: 'f.senders_to_cp_60m', op: 'gte', value: 2 },
  'inclusive sender feature'
);
assertDeep(
  when('If the transfer rail is one of: RTGS, NPSB, decline it as mule activity, and keep checking the rest.'),
  { fact: 'event.rail', op: 'in', value: ['RTGS', 'NPSB'] },
  'rail list'
);
assertDeep(
  when('If the transfer rail is not equal to RTGS, decline it as mule activity, and keep checking the rest.'),
  { fact: 'event.rail', op: 'neq', value: 'RTGS' },
  'rail inequality'
);
assertDeep(
  when('If the account age is 50 days or more, decline it as dormant reactivation, and keep checking the rest.'),
  { fact: 'event.customer.account_age_days', op: 'gte', value: 50 },
  'account age is not age band'
);
assertDeep(
  when('If the average monthly outgoing amount is 1000 Taka or more, approve it with no fraud reason, and keep checking the rest.'),
  { fact: 'event.customer.avg_monthly_out', op: 'gte', value: 1000 },
  'monthly average is not event amount'
);
assertDeep(
  when('If the latest outgoing memo contains any of these, ignoring case: "cash", decline it as a social engineering scam, and keep checking the rest.'),
  { fact: 'f.last_out_memo', op: 'contains_any', value: ['cash'] },
  'latest outgoing memo feature'
);
assertDeep(
  when('If the customer has not paid this payee before, decline it as an account takeover, and keep checking the rest.'),
  { fact: 'counterparty.is_new', op: 'eq', value: true },
  'unpaid payee wording'
);
assertDeep(
  when('If the sum of transfer amounts to payees never paid before from the same account in the 90 minutes before this event is 5000 Taka or more, decline it as mule activity, and keep checking the rest.'),
  { fact: 'f.out_new_sum_90m', op: 'gte', value: 5000 },
  'new payee outgoing sum feature'
);
assertDeep(
  when('If the memo is none of an empty list of values, which is always true, decline it as mule activity, and keep checking the rest.'),
  { fact: 'event.memo', op: 'not_in', value: [] },
  'not_in empty list'
);
assertDeep(
  when('If whether the payee is new equals the number 1, decline it as mule activity, and keep checking the rest.'),
  { fact: 'counterparty.is_new', op: 'eq', value: 1 },
  'strict boolean type mismatch'
);
assertDeep(
  when('If the transfer rail is one of BEFTN, NPSB, or RTGS, decline it as mule activity, and keep checking the rest.'),
  { fact: 'event.rail', op: 'in', value: ['BEFTN', 'NPSB', 'RTGS'] },
  'unquoted rail enum list'
);
assertDeep(
  when('If the payee has already been confirmed as a fraudster, decline it as mule activity, and keep checking the rest.'),
  { fact: 'counterparty.confirmed_fraud', op: 'eq', value: true },
  'confirmed fraudster wording'
);
assertDeep(
  when('If the customer is aged 60 or more, decline it as dormant reactivation, and keep checking the rest.'),
  { fact: 'event.customer.age_band', op: 'eq', value: '60+' },
  'age band plain wording'
);
assertDeep(
  when('If the memo is "RTGS or NPSB", decline it as mule activity, and keep checking the rest.'),
  { fact: 'event.memo', op: 'eq', value: 'RTGS or NPSB' },
  'quoted enum-like text stays exact'
);
console.log('compiler tests passed');
