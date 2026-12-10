import { deepEqual, distinctKey, getPath, inWindow, minutesBetween, parseTs } from './util';

export const MONEY_OUT_TYPES = new Set(['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY']);
export const MONEY_IN_TYPES = new Set(['SALARY_CREDIT', 'REMITTANCE_IN']);
export const MONEY_TYPES = new Set([...MONEY_OUT_TYPES, ...MONEY_IN_TYPES]);

function val(event: any, path: string): any {
  return getPath(event, path);
}

function keyOf(event: any, key: string): any {
  switch (key) {
    case 'account': return event.account_id;
    case 'customer': return event.customer?.id;
    case 'card': return event.card_id;
    case 'device': return ['TRANSFER', 'LOGIN', 'PASSWORD_RESET'].includes(event.type) ? event.device_id : undefined;
    case 'payee': return event.counterparty?.account_id;
    default: return undefined;
  }
}

function typeIn(event: any, types: string[]): boolean {
  return types.includes(event.type);
}

function timedCandidates(state: any, current: any, opts: {
  types: string[];
  key: string;
  minutes: number;
  includeCurrent?: boolean;
  filter?: (e: any) => boolean;
}): any[] | null {
  const currentKey = keyOf(current, opts.key);
  if (currentKey === undefined || currentKey === null) return null;
  const matches = (e: any) => {
    if (!typeIn(e, opts.types)) return false;
    const k = keyOf(e, opts.key);
    if (k === undefined || k === null || !deepEqual(k, currentKey)) return false;
    if (!inWindow(e.ts, current.ts, opts.minutes)) return false;
    return opts.filter ? opts.filter(e) : true;
  };
  const out = state.history.filter(matches);
  if (opts.includeCurrent && matches({ ...current })) out.push(current);
  return out;
}

function untimedCandidates(state: any, current: any, opts: {
  types: string[];
  key: string;
  filter?: (e: any) => boolean;
}): any[] | null {
  const currentKey = keyOf(current, opts.key);
  if (currentKey === undefined || currentKey === null) return null;
  return state.history.filter((e: any) => {
    if (!typeIn(e, opts.types)) return false;
    const k = keyOf(e, opts.key);
    if (k === undefined || k === null || !deepEqual(k, currentKey)) return false;
    return opts.filter ? opts.filter(e) : true;
  });
}

function countTimed(state: any, event: any, types: string[], key: string, minutes: number, filter?: (e: any) => boolean, includeCurrent = false): any {
  const xs = timedCandidates(state, event, { types, key, minutes, filter, includeCurrent });
  return xs === null ? undefined : xs.length;
}

function sumTimed(state: any, event: any, types: string[], key: string, minutes: number, filter?: (e: any) => boolean, includeCurrent = false): any {
  const xs = timedCandidates(state, event, { types, key, minutes, filter, includeCurrent });
  if (xs === null) return undefined;
  return xs.reduce((n, e) => n + (typeof e.amount === 'number' ? e.amount : 0), 0);
}

function maxTimed(state: any, event: any, types: string[], key: string, minutes: number, filter?: (e: any) => boolean, includeCurrent = false): any {
  const timed = timedCandidates(state, event, { types, key, minutes, filter, includeCurrent });
  if (timed === null) return undefined;
  const xs = timed.filter((e: any) => typeof e.amount === 'number');
  if (xs.length === 0) return undefined;
  return Math.max(...xs.map((e: any) => e.amount));
}

function distinctTimed(state: any, event: any, types: string[], key: string, minutes: number, distinctPath: string, filter?: (e: any) => boolean, includeCurrent = false): any {
  const xs = timedCandidates(state, event, { types, key, minutes, filter, includeCurrent });
  if (xs === null) return undefined;
  const seen = new Set<string>();
  for (const e of xs) {
    const v = val(e, distinctPath);
    if (v !== undefined && v !== null) seen.add(distinctKey(v));
  }
  return seen.size;
}

function latest(state: any, event: any, types: string[], key: string, filter?: (e: any) => boolean): any {
  const xs = untimedCandidates(state, event, { types, key, filter });
  if (xs === null || xs.length === 0) return undefined;
  return xs[xs.length - 1];
}

function minutesSince(state: any, event: any, types: string[], key: string, filter?: (e: any) => boolean): any {
  const x = latest(state, event, types, key, filter);
  if (!x) return undefined;
  return minutesBetween(event.ts, x.ts);
}

const OUT_TYPES = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];
const failedLogin = (e: any) => e.success === false;
const successLogin = (e: any) => e.success === true;

export function computeFeature(name: string, event: any, state: any): any {
  if (/^f\.failed_logins_(20|30|45|60)m$/.test(name)) {
    const n = Number(name.match(/^f\.failed_logins_(\d+)m$/)![1]);
    return countTimed(state, event, ['LOGIN'], 'customer', n, failedLogin);
  }
  if (/^f\.out_count_(10|15|20|25|30)m$/.test(name)) {
    const n = Number(name.match(/^f\.out_count_(\d+)m$/)![1]);
    return countTimed(state, event, OUT_TYPES, 'account', n);
  }
  if (/^f\.out_sum_(15|30|60|90)m$/.test(name)) {
    const n = Number(name.match(/^f\.out_sum_(\d+)m$/)![1]);
    return sumTimed(state, event, OUT_TYPES, 'account', n);
  }

  switch (name) {
    case 'f.agents_90m':
      return distinctTimed(state, event, ['MFS_CASHOUT'], 'account', 90, 'agent_id', undefined, true);
    case 'f.bills_20m':
      return countTimed(state, event, ['BILL_PAY'], 'account', 20);
    case 'f.card_30m':
      return countTimed(state, event, ['CARD_TXN'], 'card', 30);
    case 'f.card_cnt_5m':
      return countTimed(state, event, ['CARD_TXN'], 'card', 5);
    case 'f.card_count_10m':
      return countTimed(state, event, ['CARD_TXN'], 'card', 10);
    case 'f.card_max_120m':
      return maxTimed(state, event, ['CARD_TXN'], 'card', 120, undefined, true);
    case 'f.card_max_30m':
      return maxTimed(state, event, ['CARD_TXN'], 'card', 30);
    case 'f.card_txn_15m':
      return countTimed(state, event, ['CARD_TXN'], 'card', 15);
    case 'f.cash_count_60m':
      return countTimed(state, event, ['MFS_CASHOUT'], 'customer', 60);
    case 'f.cash_max_45m':
      return maxTimed(state, event, ['MFS_CASHOUT'], 'account', 45);
    case 'f.cashouts_10m':
      return countTimed(state, event, ['MFS_CASHOUT'], 'account', 10);
    case 'f.cp_senders_30m':
      return distinctTimed(state, event, ['TRANSFER'], 'payee', 30, 'account_id', undefined, true);
    case 'f.cust_amt_60m':
      return sumTimed(state, event, ['TRANSFER', 'LOGIN'], 'customer', 60);
    case 'f.dev_big_60m':
      return countTimed(state, event, ['TRANSFER', 'MFS_CASHOUT'], 'device', 60, (e) => typeof e.amount === 'number' && e.amount >= 10000);
    case 'f.dev_fail_30m':
      return countTimed(state, event, ['LOGIN'], 'device', 30, failedLogin);
    case 'f.dev_people_60m':
      return distinctTimed(state, event, ['LOGIN', 'TRANSFER'], 'device', 60, 'customer.id');
    case 'f.devices_60m':
      return distinctTimed(state, event, ['LOGIN'], 'customer', 60, 'device_id');
    case 'f.failed_25m':
      return countTimed(state, event, ['LOGIN'], 'customer', 25, failedLogin);
    case 'f.last_memo': {
      const x = latest(state, event, ['TRANSFER'], 'account');
      return x?.memo ?? undefined;
    }
    case 'f.last_out_memo': {
      const x = latest(state, event, ['TRANSFER', 'MFS_CASHOUT'], 'account');
      return x?.memo ?? undefined;
    }
    case 'f.last_reset_method': {
      const x = latest(state, event, ['PASSWORD_RESET'], 'customer');
      return x?.method ?? undefined;
    }
    case 'f.mins_since_device_change':
      return minutesSince(state, event, ['DEVICE_CHANGE'], 'customer');
    case 'f.mins_since_fail':
      return minutesSince(state, event, ['LOGIN'], 'customer', failedLogin);
    case 'f.mins_since_login':
      return minutesSince(state, event, ['LOGIN'], 'customer', successLogin);
    case 'f.mins_since_out':
      return minutesSince(state, event, OUT_TYPES, 'account');
    case 'f.mins_since_reset':
      return minutesSince(state, event, ['PASSWORD_RESET'], 'customer');
    case 'f.mins_since_sim_swap':
      return minutesSince(state, event, ['SIM_SWAP'], 'customer');
    case 'f.new_device': {
      const x = latest(state, event, ['DEVICE_CHANGE'], 'customer');
      return x?.new_device_id ?? undefined;
    }
    case 'f.out_cnt_60m':
      return countTimed(state, event, OUT_TYPES, 'account', 60);
    case 'f.out_new_sum_90m':
      return sumTimed(state, event, ['TRANSFER'], 'account', 90, (e) => e.counterparty?.first_seen === null || e.counterparty?.first_seen === undefined);
    case 'f.out_sum_30m_inc':
      return sumTimed(state, event, OUT_TYPES, 'account', 30, undefined, true);
    case 'f.payers_60m':
      return distinctTimed(state, event, ['TRANSFER'], 'payee', 60, 'account_id');
    case 'f.senders_15m':
      return distinctTimed(state, event, ['TRANSFER'], 'payee', 15, 'account_id', undefined, true);
    case 'f.senders_to_cp_60m':
      return distinctTimed(state, event, ['TRANSFER'], 'payee', 60, 'account_id', undefined, true);
    case 'f.small_card_10m':
      return countTimed(state, event, ['CARD_TXN'], 'card', 10, (e) => typeof e.amount === 'number' && e.amount <= 100);
    case 'f.tr_max_60m':
      return maxTimed(state, event, ['TRANSFER'], 'account', 60);
    default:
      return undefined;
  }
}

const EVENT_FACTS = new Set([
  'event.type', 'event.amount', 'event.account_id', 'event.customer.id', 'event.customer.segment',
  'event.customer.age_band', 'event.customer.account_age_days', 'event.customer.last_active_days',
  'event.customer.avg_monthly_out', 'event.customer.home_geo', 'event.geo', 'event.device_id',
  'event.rail', 'event.memo', 'event.counterparty.account_id', 'event.counterparty.bank',
  'event.counterparty.name', 'event.counterparty.first_seen', 'event.agent_id', 'event.card_id',
  'event.merchant.id', 'event.merchant.category', 'event.merchant.country', 'event.entry_mode',
  'event.biller_category', 'event.source', 'event.source_country', 'event.success', 'event.old_device_id',
  'event.new_device_id', 'event.method', 'event.beneficiary.account_id', 'event.beneficiary.bank',
  'event.beneficiary.name', 'event.ref_seq', 'event.verdict'
]);

export function computeFact(name: string, event: any, state: any): any {
  if (name.startsWith('event.')) return EVENT_FACTS.has(name) ? getPath(event, name.slice(6)) : undefined;
  if (name.startsWith('f.')) return computeFeature(name, event, state);

  switch (name) {
    case 'account.balance':
      if (!MONEY_OUT_TYPES.has(event.type) || !event.account_id) return undefined;
      return state.availableBalance(event.account_id);
    case 'txn.hour':
      if (!MONEY_OUT_TYPES.has(event.type)) return undefined;
      return Number(event.ts.slice(11, 13));
    case 'txn.geo_is_home':
      if (!['TRANSFER', 'MFS_CASHOUT'].includes(event.type) || event.geo === undefined || event.geo === null) return undefined;
      return event.geo === event.customer?.home_geo;
    case 'txn.amount_pct_of_monthly_avg':
      if (!MONEY_OUT_TYPES.has(event.type) || typeof event.amount !== 'number') return undefined;
      return Math.floor((event.amount * 100) / Math.max(1, event.customer?.avg_monthly_out ?? 0));
    case 'counterparty.is_new':
      if (event.type !== 'TRANSFER') return undefined;
      return event.counterparty?.first_seen === null || event.counterparty?.first_seen === undefined;
    case 'counterparty.first_seen_days': {
      if (event.type !== 'TRANSFER' || !event.counterparty?.first_seen) return undefined;
      const dayMs = 86400000;
      const eventDay = Date.parse(`${event.ts.slice(0, 10)}T00:00:00+06:00`);
      const firstDay = Date.parse(`${event.counterparty.first_seen}T00:00:00+06:00`);
      return Math.floor((eventDay - firstDay) / dayMs);
    }
    case 'counterparty.confirmed_fraud':
      if (event.type !== 'TRANSFER') return undefined;
      return state.confirmedFraud.has(event.counterparty?.account_id);
    case 'counterparty.mins_since_beneficiary_add': {
      if (event.type !== 'TRANSFER') return undefined;
      const payee = event.counterparty?.account_id;
      if (!payee) return undefined;
      const adds = state.history.filter((e: any) =>
        e.type === 'BENEFICIARY_ADD' &&
        e.customer?.id === event.customer?.id &&
        e.beneficiary?.account_id === payee
      );
      if (!adds.length) return undefined;
      return minutesBetween(event.ts, adds[adds.length - 1].ts);
    }
    default:
      return undefined;
  }
}

export function collectFacts(condition: any, out = new Set<string>()): Set<string> {
  if (!condition || typeof condition !== 'object') return out;
  if (typeof condition.fact === 'string') out.add(condition.fact);
  if (Array.isArray(condition.all)) for (const c of condition.all) collectFacts(c, out);
  if (Array.isArray(condition.any)) for (const c of condition.any) collectFacts(c, out);
  if (condition.not) collectFacts(condition.not, out);
  return out;
}
