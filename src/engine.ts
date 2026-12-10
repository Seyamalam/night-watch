import { compileRuleWithAI } from './ai-compiler';
import { compileRuleAsMissing, compileRuleText } from './compiler';
import { collectFacts, computeFact, MONEY_IN_TYPES, MONEY_OUT_TYPES } from './features';
import { ackBody, deepEqual, isObject } from './util';

const EVENT_TYPES = new Set([
  'ANALYST_VERDICT', 'BENEFICIARY_ADD', 'BILL_PAY', 'CARD_TXN', 'DEVICE_CHANGE', 'LOGIN',
  'MFS_CASHOUT', 'PASSWORD_RESET', 'REMITTANCE_IN', 'RULES_UPDATE', 'SALARY_CREDIT',
  'SESSION_END', 'SESSION_START', 'SIM_SWAP', 'TRANSFER'
]);

const REQUIRED: Record<string, string[]> = {
  ANALYST_VERDICT: ['ref_seq', 'verdict'],
  BENEFICIARY_ADD: ['customer', 'beneficiary'],
  BILL_PAY: ['customer', 'account_id', 'amount', 'biller_category'],
  CARD_TXN: ['customer', 'account_id', 'amount', 'card_id', 'merchant', 'entry_mode'],
  DEVICE_CHANGE: ['customer', 'old_device_id', 'new_device_id'],
  LOGIN: ['customer', 'device_id', 'geo', 'success'],
  MFS_CASHOUT: ['customer', 'account_id', 'amount', 'agent_id', 'geo'],
  PASSWORD_RESET: ['customer', 'device_id', 'method'],
  REMITTANCE_IN: ['customer', 'account_id', 'amount', 'source_country'],
  RULES_UPDATE: ['rules'],
  SALARY_CREDIT: ['customer', 'account_id', 'amount', 'source'],
  SESSION_END: [],
  SESSION_START: ['config'],
  SIM_SWAP: ['customer'],
  TRANSFER: ['customer', 'account_id', 'amount', 'rail', 'device_id', 'geo', 'counterparty'],
};

const CUSTOMER_FIELDS = ['id', 'segment', 'age_band', 'account_age_days', 'last_active_days', 'avg_monthly_out', 'home_geo'];
const SEGMENTS = new Set(['STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL']);
const AGE_BANDS = new Set(['18-25', '26-35', '36-45', '46-59', '60+']);
const RAILS = new Set(['NPSB', 'BEFTN', 'RTGS', 'INTERNAL']);
const ENTRY_MODES = new Set(['ONLINE', 'POS']);
const VERDICTS = new Set(['FRAUD', 'LEGIT']);
const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+06:00$/;

function err(status: number, code: string) {
  return { status, body: { error: code } };
}

function int(v: any): boolean {
  return typeof v === 'number' && Number.isInteger(v);
}

function str(v: any): boolean {
  return typeof v === 'string';
}

function validTs(v: any): boolean {
  if (!str(v) || !TS_RE.test(v)) return false;
  const [y, mo, d, h, mi, sec] = [
    Number(v.slice(0, 4)), Number(v.slice(5, 7)), Number(v.slice(8, 10)),
    Number(v.slice(11, 13)), Number(v.slice(14, 16)), Number(v.slice(17, 19)),
  ];
  if (h > 23 || mi > 59 || sec > 59) return false;
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function validDate(v: any): boolean {
  if (!str(v) || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, mo, d] = [Number(v.slice(0, 4)), Number(v.slice(5, 7)), Number(v.slice(8, 10))];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function missing(obj: any, fields: string[]): boolean {
  return fields.some((f) => obj[f] === undefined || obj[f] === null);
}

function validateCustomer(c: any): string | null {
  if (!isObject(c)) return 'INVALID_FIELD';
  if (missing(c, CUSTOMER_FIELDS)) return 'MISSING_FIELD';
  if (!str(c.id) || !str(c.home_geo)) return 'INVALID_FIELD';
  if (!SEGMENTS.has(c.segment) || !AGE_BANDS.has(c.age_band)) return 'INVALID_FIELD';
  if (!int(c.account_age_days) || c.account_age_days < 0 || !int(c.last_active_days) || c.last_active_days < 0 || !int(c.avg_monthly_out) || c.avg_monthly_out < 0) return 'INVALID_FIELD';
  return null;
}

function validateCounterparty(cp: any): string | null {
  if (!isObject(cp)) return 'INVALID_FIELD';
  if (missing(cp, ['account_id', 'bank', 'name']) || !('first_seen' in cp)) return 'MISSING_FIELD';
  if (!str(cp.account_id) || !str(cp.bank) || !str(cp.name)) return 'INVALID_FIELD';
  if (cp.first_seen !== null && !validDate(cp.first_seen)) return 'INVALID_FIELD';
  return null;
}

function customerProfile(customer: any): any {
  if (!isObject(customer)) return customer;
  const out: any = {};
  for (const key of CUSTOMER_FIELDS) out[key] = customer[key];
  return out;
}

function validateConfig(config: any): string | null {
  if (!isObject(config)) return 'INVALID_FIELD';
  if (missing(config, ['night_start', 'night_end', 'hold_capacity_per_hour', 'gap_timeout_ms', 'accounts', 'rules'])) return 'MISSING_FIELD';
  if (!validTs(config.night_start) || !validTs(config.night_end)) return 'INVALID_FIELD';
  if (Date.parse(config.night_end) <= Date.parse(config.night_start)) return 'INVALID_FIELD';
  if (!int(config.hold_capacity_per_hour) || config.hold_capacity_per_hour < 0) return 'INVALID_FIELD';
  if (!int(config.gap_timeout_ms) || config.gap_timeout_ms <= 0) return 'INVALID_FIELD';
  if (!Array.isArray(config.accounts)) return 'INVALID_FIELD';
  const accountIds = new Set<string>();
  const customerIds = new Set<string>();
  for (const a of config.accounts) {
    if (!isObject(a)) return 'INVALID_FIELD';
    if (missing(a, ['account_id', 'customer_id', 'balance'])) return 'MISSING_FIELD';
    if (!str(a.account_id) || !str(a.customer_id) || !int(a.balance) || a.balance < 0) return 'INVALID_FIELD';
    if (accountIds.has(a.account_id) || customerIds.has(a.customer_id)) return 'INVALID_FIELD';
    accountIds.add(a.account_id);
    customerIds.add(a.customer_id);
  }
  if (!isObject(config.rules)) return 'INVALID_FIELD';
  return null;
}

function validateEvent(event: any, state: NightState): any | null {
  if (!isObject(event)) return err(400, 'MALFORMED_JSON');
  if (missing(event, ['session_id', 'seq', 'type', 'ts', 'received_at'])) return err(400, 'MISSING_FIELD');
  if (!str(event.session_id) || !int(event.seq) || event.seq <= 0) return err(400, 'INVALID_FIELD');
  if (!str(event.type)) return err(400, 'INVALID_FIELD');
  if (!EVENT_TYPES.has(event.type)) return err(400, 'UNKNOWN_TYPE');
  if (!validTs(event.ts) || !validTs(event.received_at)) return err(400, 'INVALID_FIELD');
  if (Date.parse(event.received_at) < Date.parse(event.ts)) return err(400, 'INVALID_FIELD');
  if (event.type === 'SESSION_START' && event.seq !== 1) return err(400, 'INVALID_FIELD');
  if (state.started && event.type === 'SESSION_START') return err(400, 'INVALID_FIELD');
  if (!state.started && event.type !== 'SESSION_START') return err(400, 'UNKNOWN_SESSION');

  const req = REQUIRED[event.type] || [];
  if (missing(event, req)) return err(400, 'MISSING_FIELD');

  if ((MONEY_OUT_TYPES.has(event.type) || MONEY_IN_TYPES.has(event.type)) && (!int(event.amount) || event.amount <= 0)) return err(400, 'INVALID_FIELD');
  if ((MONEY_OUT_TYPES.has(event.type) || MONEY_IN_TYPES.has(event.type)) && !str(event.account_id)) return err(400, 'INVALID_FIELD');
  if ((event.type === 'TRANSFER' || event.type === 'MFS_CASHOUT') && 'memo' in event && event.memo !== null && !str(event.memo)) return err(400, 'INVALID_FIELD');
  const hasCustomer = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY', 'REMITTANCE_IN', 'SALARY_CREDIT', 'LOGIN', 'DEVICE_CHANGE', 'PASSWORD_RESET', 'BENEFICIARY_ADD', 'SIM_SWAP'].includes(event.type);
  if (hasCustomer) {
    const e = validateCustomer(event.customer);
    if (e) return err(400, e);
    if (state.started && ![...state.accounts.values()].some((a) => a.customer_id === event.customer.id)) {
      return err(400, 'INVALID_FIELD');
    }
  }

  switch (event.type) {
    case 'TRANSFER': {
      if (!RAILS.has(event.rail) || !str(event.device_id) || !str(event.geo)) return err(400, 'INVALID_FIELD');
      const e = validateCounterparty(event.counterparty);
      if (e) return err(400, e);
      if (event.counterparty.first_seen !== null && event.counterparty.first_seen > event.ts.slice(0, 10)) return err(400, 'INVALID_FIELD');
      break;
    }
    case 'MFS_CASHOUT':
      if (!str(event.agent_id) || !str(event.geo)) return err(400, 'INVALID_FIELD');
      break;
    case 'CARD_TXN': {
      if (!str(event.card_id) || !ENTRY_MODES.has(event.entry_mode)) return err(400, 'INVALID_FIELD');
      const m = event.merchant;
      if (!isObject(m)) return err(400, 'INVALID_FIELD');
      if (missing(m, ['id', 'category', 'country'])) return err(400, 'MISSING_FIELD');
      if (!str(m.id) || !str(m.category) || !str(m.country)) return err(400, 'INVALID_FIELD');
      break;
    }
    case 'BILL_PAY':
      if (!str(event.biller_category)) return err(400, 'INVALID_FIELD');
      break;
    case 'DEVICE_CHANGE':
      if (!str(event.old_device_id) || !str(event.new_device_id)) return err(400, 'INVALID_FIELD');
      break;
    case 'LOGIN':
      if (!str(event.device_id) || !str(event.geo) || typeof event.success !== 'boolean') return err(400, 'INVALID_FIELD');
      break;
    case 'PASSWORD_RESET':
      if (!str(event.device_id) || !str(event.method)) return err(400, 'INVALID_FIELD');
      break;
    case 'REMITTANCE_IN':
      if (!str(event.source_country)) return err(400, 'INVALID_FIELD');
      break;
    case 'SALARY_CREDIT':
      if (!str(event.source)) return err(400, 'INVALID_FIELD');
      break;
    case 'BENEFICIARY_ADD': {
      const b = event.beneficiary;
      if (!isObject(b)) return err(400, 'INVALID_FIELD');
      if (missing(b, ['account_id', 'bank', 'name'])) return err(400, 'MISSING_FIELD');
      if (!str(b.account_id) || !str(b.bank) || !str(b.name)) return err(400, 'INVALID_FIELD');
      break;
    }
    case 'ANALYST_VERDICT':
      if (!int(event.ref_seq) || event.ref_seq <= 0 || !VERDICTS.has(event.verdict)) return err(400, 'INVALID_FIELD');
      break;
    case 'RULES_UPDATE':
      if (!isObject(event.rules)) return err(400, 'INVALID_FIELD');
      break;
    case 'SESSION_START': {
      const e = validateConfig(event.config);
      if (e) return err(400, e);
      break;
    }
  }

  const nightConfig = event.type === 'SESSION_START' ? event.config : state.config;
  if (nightConfig && validTs(nightConfig.night_start) && validTs(nightConfig.night_end)) {
    const eventTime = Date.parse(event.ts);
    if (eventTime < Date.parse(nightConfig.night_start) || eventTime > Date.parse(nightConfig.night_end)) {
      return err(400, 'INVALID_FIELD');
    }
  }

  if ((MONEY_OUT_TYPES.has(event.type) || MONEY_IN_TYPES.has(event.type))) {
    const account = state.accounts.get(event.account_id);
    if (!account) return err(400, 'UNKNOWN_ACCOUNT');
    if (event.customer?.id && account.customer_id !== event.customer.id) return err(400, 'INVALID_FIELD');
  }
  if (event.type === 'TRANSFER' && event.rail === 'INTERNAL') {
    if (!state.accounts.has(event.counterparty.account_id)) return err(400, 'UNKNOWN_ACCOUNT');
    if (event.counterparty.account_id === event.account_id) return err(400, 'INVALID_FIELD');
  }
  return null;
}

function compareStrictEqual(a: any, b: any): boolean {
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object' || a === null || b === null) return a === b;
  return deepEqual(a, b);
}

function evalCondition(cond: any, event: any, state: NightState): boolean {
  if (!cond) return false;
  if (Array.isArray(cond.all)) return cond.all.every((c: any) => evalCondition(c, event, state));
  if (Array.isArray(cond.any)) return cond.any.some((c: any) => evalCondition(c, event, state));
  if (cond.not) return !evalCondition(cond.not, event, state);
  const value = computeFact(cond.fact, event, state);
  const missing = value === undefined || value === null;
  const expected = cond.value;
  switch (cond.op) {
    case 'is_missing': return missing;
    case 'eq':
      if (missing) return false;
      return compareStrictEqual(value, expected);
    case 'neq':
      if (missing || expected === null || typeof value !== typeof expected || typeof value === 'object') return false;
      return !compareStrictEqual(value, expected);
    case 'gt': return typeof value === 'number' && typeof expected === 'number' && value > expected;
    case 'gte': return typeof value === 'number' && typeof expected === 'number' && value >= expected;
    case 'lt': return typeof value === 'number' && typeof expected === 'number' && value < expected;
    case 'lte': return typeof value === 'number' && typeof expected === 'number' && value <= expected;
    case 'in':
      if (missing || !Array.isArray(expected)) return false;
      return expected.some((x) => compareStrictEqual(value, x));
    case 'not_in':
      if (missing || !Array.isArray(expected)) return false;
      return !expected.some((x) => compareStrictEqual(value, x));
    case 'contains_any':
      if (missing || typeof value !== 'string' || !Array.isArray(expected)) return false;
      const hay = value.normalize('NFC').toLowerCase();
      return expected.some((x) => typeof x === 'string' && hay.includes(x.normalize('NFC').toLowerCase()));
    default: return false;
  }
}

const BUILTINS = new Set([
  'account.balance', 'txn.hour', 'txn.geo_is_home', 'txn.amount_pct_of_monthly_avg',
  'counterparty.is_new', 'counterparty.first_seen_days', 'counterparty.confirmed_fraud',
  'counterparty.mins_since_beneficiary_add'
]);

export class NightState {
  ai: any;
  gatewayApiKey?: string;

  constructor(ai: any = null, gatewayApiKey?: string) {
    this.ai = ai;
    this.gatewayApiKey = gatewayApiKey;
  }

  started = false;
  ended = false;
  config: any = null;
  accounts = new Map<string, any>();
  history: any[] = [];
  confirmedFraud = new Set<string>();
  openHolds = new Map<number, any>();
  holdUse = new Map<string, number>();
  processed = new Map<number, any>();
  ruleset: any = { default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] };

  initialize(config: any) {
    this.config = config;
    this.accounts.clear();
    for (const a of config.accounts) {
      this.accounts.set(a.account_id, {
        account_id: a.account_id,
        customer_id: a.customer_id,
        opening: a.balance,
        credits: 0,
        debits: 0,
        reserved: 0,
        frozen: false,
      });
    }
    this.started = true;
  }

  availableBalance(accountId: string): number {
    const a = this.accounts.get(accountId);
    if (!a) return 0;
    return a.opening + a.credits - a.debits - a.reserved;
  }

  credit(accountId: string, amount: number) {
    const a = this.accounts.get(accountId);
    if (a) a.credits += amount;
  }

  debit(accountId: string, amount: number) {
    const a = this.accounts.get(accountId);
    if (a) a.debits += amount;
  }

  reserve(accountId: string, amount: number) {
    const a = this.accounts.get(accountId);
    if (a) a.reserved += amount;
  }

  unreserve(accountId: string, amount: number) {
    const a = this.accounts.get(accountId);
    if (a) a.reserved -= amount;
  }

  async compile(input: any) {
    const rules: any[] = [];
    const aiJobs: Array<{ index: number; rule: any }> = [];
    for (const [index, rule] of (input.rules || []).entries()) {
      const compiled = compileRuleText(rule.text);
      if (compiled) rules[index] = { id: rule.id, priority: rule.priority, enabled: rule.enabled, ...compiled };
      else if (rule.enabled === false) rules[index] = { id: rule.id, priority: rule.priority, enabled: rule.enabled, ...compileRuleAsMissing(rule.text) };
      else aiJobs.push({ index, rule });
    }
    if (aiJobs.length) {
      const aiRules = await Promise.all(aiJobs.map(({ rule }) => Promise.race([
        compileRuleWithAI(rule, this.ai, this.gatewayApiKey),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4600)),
      ])));
      for (const [jobIndex, compiled] of aiRules.entries()) {
        const job = aiJobs[jobIndex];
        rules[job.index] = compiled || { id: job.rule.id, priority: job.rule.priority, enabled: job.rule.enabled, ...compileRuleAsMissing(job.rule.text) };
      }
    }
    return { version: input.version, default: input.default, rules };
  }

  async process(event: any): Promise<{ status: number; body: any }> {
    let result: { status: number; body: any };
    switch (event.type) {
      case 'SESSION_START':
        result = await this.processSessionStart(event);
        break;
      case 'RULES_UPDATE':
        result = await this.processRulesUpdate(event);
        break;
      case 'ANALYST_VERDICT':
        this.processVerdict(event);
        result = { status: 200, body: ackBody() };
        break;
      case 'TRANSFER':
      case 'MFS_CASHOUT':
      case 'CARD_TXN':
      case 'BILL_PAY':
      case 'SALARY_CREDIT':
      case 'REMITTANCE_IN':
        result = { status: 200, body: this.processMoney(event) };
        break;
      default:
        if (event.type === 'SESSION_END') this.ended = true;
        result = { status: 200, body: ackBody() };
        break;
    }
    this.history.push(event);
    this.processed.set(event.seq, {
      type: event.type,
      decision: result.body?.decision,
      amount: event.amount,
      account_id: event.account_id,
      counterparty: event.counterparty?.account_id,
      payload: event,
    });
    return result;
  }

  async processSessionStart(event: any) {
    this.initialize(event.config);
    const compiled = await this.compile(event.config.rules);
    if (!compiled) {
      this.ruleset = { default: event.config.rules.default, rules: [] };
      return err(422, 'COMPILATION_FAILED');
    }
    this.ruleset = compiled;
    return { status: 200, body: ackBody() };
  }

  async processRulesUpdate(event: any) {
    const compiled = await this.compile(event.rules);
    if (!compiled) return err(422, 'COMPILATION_FAILED');
    this.ruleset = compiled;
    return { status: 200, body: ackBody() };
  }

  processVerdict(event: any) {
    const target = this.processed.get(event.ref_seq);
    if (event.verdict === 'FRAUD' && target?.type === 'TRANSFER' && target.counterparty) {
      this.confirmedFraud.add(target.counterparty);
    }
    const hold = this.openHolds.get(event.ref_seq);
    if (!hold) return;
    this.unreserve(hold.account_id, hold.amount);
    if (event.verdict === 'LEGIT') {
      this.debit(hold.account_id, hold.amount);
      if (hold.internal_receiver) this.credit(hold.internal_receiver, hold.amount);
    }
    this.openHolds.delete(event.ref_seq);
  }

  evaluateRules(event: any) {
    const enabled = (this.ruleset.rules || []).filter((r: any) => r.enabled !== false)
      .sort((a: any, b: any) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const matched: any[] = [];
    for (const rule of enabled) {
      if (evalCondition(rule.when, event, this)) {
        matched.push(rule);
        if (rule.stop) break;
      }
    }
    let outcome = this.ruleset.default;
    let winning: any[] = [];
    if (matched.length) {
      const rank = (decision: string) => decision === 'DECLINE' ? 3 : decision === 'HOLD' ? 2 : 1;
      const best = Math.max(...matched.map((r) => rank(r.then?.decision)));
      winning = matched.filter((r) => rank(r.then?.decision) === best);
      outcome = winning[0].then;
    }
    let reasons = winning.length ? winning.map((r) => r.then.reason || 'NONE') : [this.ruleset.default?.reason || 'NONE'];
    if (reasons.length > 1) reasons = reasons.filter((r) => r !== 'NONE');
    return {
      decision: outcome.decision,
      reason_codes: reasons.length ? reasons : ['NONE'],
      matched_rules: matched.map((r) => r.id),
      matched,
    };
  }

  ruleFacts(event: any): any {
    const names = new Set<string>();
    const ordered = (this.ruleset.rules || [])
      .filter((r: any) => r.enabled !== false)
      .sort((a: any, b: any) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const rule of ordered) {
      for (const f of collectFacts(rule.when)) {
        if (!f.startsWith('event.')) names.add(f);
      }
    }
    const out: any = {};
    for (const f of names) {
      if (!f.startsWith('f.') && !BUILTINS.has(f)) continue;
      const v = computeFact(f, event, this);
      out[f] = v === undefined ? null : v;
    }
    return out;
  }

  baseMoneyBody(decision: string, reasons: string[], event: any, explanation: string) {
    return {
      decision,
      reason_codes: reasons,
      matched_rules: [],
      actions: [],
      balance_after: this.availableBalance(event.account_id),
      explanation,
    };
  }

  processMoney(event: any) {
    if (MONEY_IN_TYPES.has(event.type)) {
      this.credit(event.account_id, event.amount);
      return this.baseMoneyBody('APPROVE', ['NONE'], event, `APPROVE incoming credit of ${event.amount} Taka; no rules evaluated.`);
    }

    const account = this.accounts.get(event.account_id);
    if (account?.frozen) {
      return this.baseMoneyBody('DECLINE', ['ACCOUNT_FROZEN'], event, 'DECLINE because the source account is frozen.');
    }
    if (this.availableBalance(event.account_id) < event.amount) {
      return this.baseMoneyBody('DECLINE', ['INSUFFICIENT_FUNDS'], event, 'DECLINE because available balance is lower than the amount.');
    }

    const facts = this.ruleFacts(event);
    const evaluated = this.evaluateRules(event);
    let decision = evaluated.decision;
    let reasons = evaluated.reason_codes;

    if (decision === 'HOLD') {
      const hourKey = event.ts.slice(0, 13);
      const used = this.holdUse.get(hourKey) || 0;
      if (used >= this.config.hold_capacity_per_hour) {
        decision = 'APPROVE';
        reasons = ['HOLD_CAPACITY_EXCEEDED'];
      } else {
        this.holdUse.set(hourKey, used + 1);
      }
    }

    const freezeRule = decision === 'DECLINE' && evaluated.matched.some((r: any) => r.then?.decision === 'DECLINE' && r.then?.freeze === true);
    const actions = freezeRule ? [{ type: 'FREEZE', account_id: event.account_id }] : [];

    if (decision === 'APPROVE') {
      this.debit(event.account_id, event.amount);
      if (event.type === 'TRANSFER' && event.rail === 'INTERNAL') this.credit(event.counterparty.account_id, event.amount);
    } else if (decision === 'HOLD') {
      this.reserve(event.account_id, event.amount);
      this.openHolds.set(event.seq, {
        account_id: event.account_id,
        amount: event.amount,
        internal_receiver: event.type === 'TRANSFER' && event.rail === 'INTERNAL' ? event.counterparty.account_id : null,
      });
    } else if (freezeRule) {
      account.frozen = true;
    }

    const firstRule = evaluated.matched_rules[0];
    const factText = Object.entries(facts).map(([k, v]) => `${k}=${v}`).join(', ');
    return {
      decision,
      reason_codes: reasons,
      matched_rules: evaluated.matched_rules,
      actions,
      balance_after: this.availableBalance(event.account_id),
      facts,
      explanation: firstRule
        ? `${decision} by ${evaluated.matched_rules.join(', ')} (${reasons.join(', ')}); facts: ${factText}.`
        : `${decision} by ruleset default (${reasons.join(', ')}); facts: ${factText}.`,
    };
  }
}

function validateSequencedEvent(event: any, state: NightState): any | null {
  const previous = state.history[state.history.length - 1];
  if (previous && Date.parse(event.ts) <= Date.parse(previous.ts)) return err(400, 'INVALID_FIELD');
  if (state.ended) return err(400, 'INVALID_FIELD');
  if (event.customer?.id) {
    const profile = customerProfile(event.customer);
    const conflict = state.history.some((x: any) => x.customer?.id === event.customer.id && !deepEqual(customerProfile(x.customer), profile));
    if (conflict) return err(400, 'INVALID_FIELD');
  }
  return null;
}

function sameDeliveredPayload(a: any, b: any): boolean {
  if (!isObject(a) || !isObject(b)) return deepEqual(a, b);
  const aHasReceivedAt = Object.prototype.hasOwnProperty.call(a, 'received_at');
  const bHasReceivedAt = Object.prototype.hasOwnProperty.call(b, 'received_at');
  if (aHasReceivedAt !== bHasReceivedAt || typeof a.received_at !== typeof b.received_at) return false;
  const aa = { ...a };
  const bb = { ...b };
  delete aa.received_at;
  delete bb.received_at;
  return deepEqual(aa, bb);
}

interface PendingItem {
  payload: any;
  waiters: Array<(value: any) => void>;
}

export class SessionCoordinator {
  state: NightState;
  advanceChain: Promise<void> = Promise.resolve();

  constructor(ai: any = null, gatewayApiKey?: string) {
    this.state = new NightState(ai, gatewayApiKey);
  }
  nextSeq = 1;
  results = new Map<number, any>();
  pending = new Map<number, PendingItem>();
  givenUp = new Set<number>();
  inFlight: { seq: number; item: PendingItem } | null = null;
  gapTimer: any = null;
  gapEpoch = 0;
  gapExpiredFor: number | null = null;

  validationState(): NightState {
    if (this.state.started) return this.state;
    const startItem = this.pending.get(1);
    const config = startItem?.payload?.type === 'SESSION_START' ? startItem.payload.config : null;
    if (!config) return this.state;
    const shadow = Object.assign(Object.create(Object.getPrototypeOf(this.state)), this.state);
    shadow.started = true;
    shadow.config = config;
    shadow.accounts = new Map((config.accounts || []).map((a: any) => [a.account_id, {
      account_id: a.account_id,
      customer_id: a.customer_id,
      opening: a.balance,
      credits: 0,
      debits: 0,
      reserved: 0,
      frozen: false,
    }]));
    return shadow;
  }

  validate(event: any) {
    return validateEvent(event, this.validationState());
  }

  async handle(event: any): Promise<{ status: number; body: any }> {
    const seq = isObject(event) && int(event.seq) ? event.seq : null;
    if (seq !== null) {
      const prior = this.results.get(seq);
      if (prior) {
        if (!sameDeliveredPayload(prior.payload, event)) return err(409, 'PAYLOAD_MISMATCH');
        return { status: prior.status, body: prior.body };
      }
      if (this.inFlight?.seq === seq) {
        if (!sameDeliveredPayload(this.inFlight.item.payload, event)) return err(409, 'PAYLOAD_MISMATCH');
        return new Promise((resolve) => this.inFlight!.item.waiters.push(resolve));
      }
      const existingPending = this.pending.get(seq);
      if (existingPending) {
        if (!sameDeliveredPayload(existingPending.payload, event)) return err(409, 'PAYLOAD_MISMATCH');
        return new Promise((resolve) => existingPending.waiters.push(resolve));
      }
    }

    const validation = this.validate(event);
    if (validation) return validation;
    if (seq === null) return err(400, 'INVALID_FIELD');
    if (seq < this.nextSeq || this.givenUp.has(seq)) return err(409, 'STALE_SEQ');

    const item: PendingItem = { payload: event, waiters: [] };
    this.pending.set(seq, item);
    const promise = new Promise<any>((resolve) => item.waiters.push(resolve));
    void this.scheduleAdvance();
    return promise;
  }

  clearGapTimer() {
    if (this.gapTimer) clearTimeout(this.gapTimer);
    this.gapTimer = null;
    this.gapExpiredFor = null;
    this.gapEpoch++;
  }

  scheduleAdvance(): Promise<void> {
    this.advanceChain = this.advanceChain.catch(() => undefined).then(() => this.advanceLoop());
    return this.advanceChain;
  }

  async advanceLoop() {
    while (true) {
      for (const [seq, staleItem] of [...this.pending.entries()]) {
        if (seq < this.nextSeq || this.givenUp.has(seq)) {
          this.pending.delete(seq);
          for (const resolve of staleItem.waiters) resolve(err(409, 'STALE_SEQ'));
        }
      }
      const item = this.pending.get(this.nextSeq);
      if (item) {
        this.pending.delete(this.nextSeq);
        const sequencedValidation = validateSequencedEvent(item.payload, this.state);
        if (sequencedValidation) {
          for (const resolve of item.waiters) resolve({ status: sequencedValidation.status, body: sequencedValidation.body });
          continue;
        }
        this.inFlight = { seq: this.nextSeq, item };
        try {
          const result = await this.state.process(item.payload);
          const stored = { payload: item.payload, status: result.status, body: result.body };
          this.results.set(this.nextSeq, stored);
          for (const resolve of item.waiters) resolve({ status: result.status, body: result.body });
          this.nextSeq++;
          this.clearGapTimer();
        } catch (error) {
          for (const resolve of item.waiters) resolve({ status: 500, body: { error: 'INTERNAL' } });
        } finally {
          this.inFlight = null;
        }
        continue;
      }

      const future = [...this.pending.keys()].filter((s) => s > this.nextSeq).sort((a, b) => a - b)[0];
      if (future === undefined) {
        this.clearGapTimer();
        break;
      }

      const gapMs = this.state.config?.gap_timeout_ms ?? 1500;
      if (this.gapExpiredFor === this.nextSeq) {
        for (let s = this.nextSeq; s < future; s++) this.givenUp.add(s);
        this.nextSeq = future;
        this.clearGapTimer();
        continue;
      }

      if (!this.gapTimer) {
        const missingSeq = this.nextSeq;
        const epoch = ++this.gapEpoch;
        this.gapTimer = setTimeout(() => {
          if (epoch !== this.gapEpoch) return;
          this.gapTimer = null;
          this.gapExpiredFor = missingSeq;
          void this.scheduleAdvance();
        }, gapMs);
      }
      break;
    }
  }
}
