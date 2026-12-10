import { createGateway, generateText } from 'ai';

const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

export const LANGUAGE_BRIEF = `
You compile Byte City Night Watch fraud rules from constrained spoken English into exact JSON ASTs.
Return only valid JSON, no markdown and no explanation.

Output shape:
{"rules":[{"id":"same id","when":condition,"then":{"decision":"APPROVE|HOLD|DECLINE","reason":"ACCOUNT_TAKEOVER|MULE_ACTIVITY|SOCIAL_ENGINEERING_SCAM|CARD_TESTING|DORMANT_REACTIVATION|NONE","freeze":boolean},"stop":boolean}]}

Condition shape: {"fact":"keyword","op":"eq|neq|gt|gte|lt|lte|in|not_in|contains_any|is_missing","value":value} or {"all":[condition...]} or {"any":[condition...]} or {"not":condition}.
Empty all is true; empty any is false. Missing/null facts make every operator false except is_missing. Types are strict.

Outcome wording: approve it, hold it for the analysts, decline it. Reasons: account takeover, mule activity, social engineering scam, card testing, dormant reactivation, no fraud reason. "freeze the account" means freeze true. "don't check any further rules" means stop true; "keep checking the rest" means stop false. Outcome may appear before or after the condition.

Event type keywords: LOGIN, DEVICE_CHANGE, SIM_SWAP, PASSWORD_RESET, BENEFICIARY_ADD, TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY, SALARY_CREDIT, REMITTANCE_IN, ANALYST_VERDICT.

Event fact keywords: event.type, event.amount, event.account_id, event.customer.id, event.customer.segment, event.customer.age_band, event.customer.account_age_days, event.customer.last_active_days, event.customer.avg_monthly_out, event.customer.home_geo, event.geo, event.device_id, event.rail, event.memo, event.counterparty.account_id, event.counterparty.bank, event.counterparty.name, event.counterparty.first_seen, event.agent_id, event.card_id, event.merchant.id, event.merchant.category, event.merchant.country, event.entry_mode, event.biller_category, event.source, event.source_country, event.success, event.old_device_id, event.new_device_id, event.method, event.beneficiary.account_id, event.beneficiary.bank, event.beneficiary.name, event.ref_seq, event.verdict.

Built-in fact keywords and exact meanings:
account.balance = spendable balance just before this money-out event. txn.hour = Dhaka hour. txn.geo_is_home = event geo exactly equals customer home geo. txn.amount_pct_of_monthly_avg = floor(amount*100/max(1,avg_monthly_out)); if text says the amount is more than 300 percent of monthly average, use this fact gt 300, never a fact-to-fact comparison. counterparty.is_new = transfer payee first_seen null. counterparty.first_seen_days = calendar days since first paying this payee. counterparty.confirmed_fraud = analysts confirmed this payee as fraudster. counterparty.mins_since_beneficiary_add = minutes since this customer last added this payee as beneficiary; this keyword starts with counterparty, not f.

Feature keywords and meanings:
f.agents_90m distinct agents among MFS cash-outs same account in 90m, current counts.
f.bills_20m bill payments same account in 20m.
f.card_30m card payments same card in 30m.
f.card_cnt_5m card payments same card in 5m.
f.card_count_10m card payments same card in 10m.
f.card_max_120m largest card payment amount same card in 120m, current counts.
f.card_max_30m largest card payment amount same card in 30m.
f.card_txn_15m card payments same card in 15m.
f.cash_count_60m MFS cash-outs same customer in 60m.
f.cash_max_45m largest MFS cash-out amount same account in 45m.
f.cashouts_10m MFS cash-outs same account in 10m.
f.cp_senders_30m distinct sender accounts among transfers to same payee in 30m, current counts.
f.cust_amt_60m sum of amounts of transfers/logins same customer in 60m.
f.dev_big_60m transfers/MFS cash-outs amount at least 10000 same device in 60m.
f.dev_fail_30m failed logins same device in 30m.
f.dev_people_60m distinct customers among logins/transfers same device in 60m.
f.devices_60m distinct devices among logins same customer in 60m.
f.failed_25m failed logins same customer in 25m.
f.failed_logins_Nm failed logins same customer in N minutes; N only 20,30,45,60.
f.last_memo memo of latest earlier transfer same account.
f.last_out_memo memo of latest earlier transfer/MFS cash-out same account.
f.last_reset_method method of latest earlier password reset same customer.
f.mins_since_device_change minutes since latest device change same customer.
f.mins_since_fail minutes since latest failed login same customer.
f.mins_since_login minutes since latest successful login same customer.
f.mins_since_out minutes since latest transfer/MFS cash-out/card payment/bill payment same account.
f.mins_since_reset minutes since latest password reset same customer.
f.mins_since_sim_swap minutes since latest SIM swap same customer.
f.new_device new_device_id of latest device change same customer.
f.out_cnt_60m outgoing payments (transfers, MFS cash-outs, card payments or bill payments) same account in 60m.
f.out_count_Nm outgoing payments same account in N minutes; N only 10,15,20,25,30.
f.out_new_sum_90m sum of transfer amounts same account to first_seen-null payees in 90m.
f.out_sum_30m_inc sum of outgoing payment amounts same account in 30m, current counts.
f.out_sum_Nm sum of outgoing payment amounts same account in N minutes; N only 15,30,60,90.
f.payers_60m distinct sender accounts among transfers to same payee in 60m.
f.senders_15m distinct sender accounts among transfers to same payee in 15m, current counts.
f.senders_to_cp_60m distinct sender accounts among transfers to same payee in 60m, current counts.
f.small_card_10m card payments amount at most 100 same card in 10m.
f.tr_max_60m largest transfer amount same account in 60m.

Enum values are always exact uppercase literals. In particular, "elderly customer" means event.customer.segment eq "ELDERLY" (never age_band and never lowercase). Age bands only use "18-25", "26-35", "36-45", "46-59", "60+".

Wording conventions: numbers are digits and exact. "X or more"/"at least X"=gte; "X or less"/"no more than X"=lte; "more than X"=gt; "less than X"=lt. "is not equal to"/"something other than"=neq. "is missing or null"=is_missing. "is one of"=in, "is none of"=not_in, "contains any of these, ignoring case"=contains_any. Quoted open text keeps exact case/spacing. Plain enum words map exactly: RTGS/NPSB/BEFTN/INTERNAL, customer segments, age bands, ONLINE/POS, event types. Never infer extra conditions. Never rewrite a comparison through not when a direct operator exists: missing facts make comparisons false, so gt 30 is not the same as not lte 30. freeze is true only when the exact outcome phrase says freeze the account; otherwise false, even for decline rules. Use the simplest direct condition without unnecessary any/all wrappers when possible. If the text mentions a fact the keyword table does not define, use fact "unknown.concept" so it evaluates as missing.

Example input text:
"If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules."
Correct when:
{"all":[{"fact":"f.mins_since_sim_swap","op":"lte","value":60},{"fact":"counterparty.is_new","op":"eq","value":true},{"any":[{"fact":"event.amount","op":"gte","value":50000},{"fact":"f.out_count_10m","op":"gte","value":1}]}]}
`;

function extractJson(text: string): any {
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  try { return JSON.parse(cleaned); } catch (_) {}
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
  throw new Error('No JSON object in model response');
}

function validCondition(x: any, depth = 0): boolean {
  if (!x || typeof x !== 'object' || depth > 5) return false;
  if (Array.isArray(x.all)) return x.all.every((c) => validCondition(c, depth + 1));
  if (Array.isArray(x.any)) return x.any.every((c) => validCondition(c, depth + 1));
  if (x.not) return validCondition(x.not, depth + 1);
  if (typeof x.fact !== 'string' || typeof x.op !== 'string' || (x.op !== 'is_missing' && !('value' in x))) return false;
  const v = x.value;
  switch (x.op) {
    case 'eq':
    case 'neq':
      return v === null || ['string', 'number', 'boolean'].includes(typeof v);
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte':
      return typeof v === 'number' && Number.isInteger(v);
    case 'in':
    case 'not_in':
      return Array.isArray(v) && v.every((item) => item === null || ['string', 'number', 'boolean'].includes(typeof item));
    case 'contains_any':
      return Array.isArray(v) && v.every((item) => typeof item === 'string');
    case 'is_missing':
      return true;
    default:
      return false;
  }
}

function normalizeCondition(x: any): any {
  if (!x || typeof x !== 'object') return x;
  if (Array.isArray(x.all)) return { ...x, all: x.all.map(normalizeCondition) };
  if (Array.isArray(x.any)) return { ...x, any: x.any.map(normalizeCondition) };
  if (x.not) return { ...x, not: normalizeCondition(x.not) };
  const out = { ...x };
  if (out.op === 'is_missing' && !('value' in out)) out.value = null;
  const v = out.value;
  if (out.fact === 'event.customer.age_band' && typeof v === 'string' && v.toLowerCase() === 'elderly') {
    out.fact = 'event.customer.segment';
    out.value = 'ELDERLY';
  }
  if (out.fact === 'event.customer.segment' && typeof out.value === 'string') out.value = out.value.toUpperCase().replace(/\s+/g, '_');
  if (out.fact === 'event.rail' && typeof out.value === 'string') out.value = out.value.toUpperCase();
  if (out.fact === 'event.entry_mode' && typeof out.value === 'string') out.value = out.value.toUpperCase();
  if (out.fact === 'event.type' && typeof out.value === 'string') {
    const normalizedType = out.value.toUpperCase().replace(/\s+|-/g, '_');
    out.value = ({ CARD_PAYMENT: 'CARD_TXN', MFS_CASH_OUT: 'MFS_CASHOUT', BILL_PAYMENT: 'BILL_PAY', INCOMING_REMITTANCE: 'REMITTANCE_IN' } as any)[normalizedType] || normalizedType;
  }
  if (['event.customer.segment', 'event.rail', 'event.entry_mode', 'event.type'].includes(out.fact) && Array.isArray(out.value)) {
    out.value = out.value.map((item: any) => {
      if (typeof item !== 'string') return item;
      const normalizedItem = item.toUpperCase().replace(/\s+|-/g, '_');
      return out.fact === 'event.type' ? (({ CARD_PAYMENT: 'CARD_TXN', MFS_CASH_OUT: 'MFS_CASHOUT', BILL_PAYMENT: 'BILL_PAY', INCOMING_REMITTANCE: 'REMITTANCE_IN' } as any)[normalizedItem] || normalizedItem) : normalizedItem;
    });
  }
  if (out.fact === 'f.mins_since_beneficiary_add') out.fact = 'counterparty.mins_since_beneficiary_add';
  return out;
}

function maskQuotedText(text: string): string {
  let out = '';
  let quote = false;
  for (const ch of text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"')) {
    if (ch === '"') {
      quote = !quote;
      out += ch;
    } else out += quote ? ' ' : ch;
  }
  return out;
}

function outcomeFromText(text: string) {
  const masked = maskQuotedText(text);
  const dm = masked.match(/\b(approve|hold|decline)\b/i);
  const dw = dm?.[1]?.toLowerCase();
  let reason = 'NONE';
  if (/account takeover/i.test(masked)) reason = 'ACCOUNT_TAKEOVER';
  else if (/mule activity/i.test(masked)) reason = 'MULE_ACTIVITY';
  else if (/social engineering scam/i.test(masked)) reason = 'SOCIAL_ENGINEERING_SCAM';
  else if (/card testing/i.test(masked)) reason = 'CARD_TESTING';
  else if (/dormant reactivation/i.test(masked)) reason = 'DORMANT_REACTIVATION';
  return {
    decision: dw === 'approve' ? 'APPROVE' : dw === 'hold' ? 'HOLD' : dw === 'decline' ? 'DECLINE' : null,
    reason,
    freeze: /freeze the account/i.test(masked),
    stop: /don't check any further rules|do not check any further rules/i.test(masked),
  };
}

function validateCompiled(output: any, inputRules: any[]): any | null {
  if (!output || !Array.isArray(output.rules)) return null;
  const byId = new Map(output.rules.map((r: any) => [r.id, r]));
  const rules = [];
  for (const source of inputRules) {
    const r: any = byId.get(source.id);
    if (!r || !validCondition(r.when)) return null;
    if (!r.then || !['APPROVE','HOLD','DECLINE'].includes(r.then.decision)) return null;
    if (!['ACCOUNT_TAKEOVER','MULE_ACTIVITY','SOCIAL_ENGINEERING_SCAM','CARD_TESTING','DORMANT_REACTIVATION','NONE'].includes(r.then.reason)) return null;
    const outcome = outcomeFromText(source.text || '');
    rules.push({
      id: source.id,
      priority: source.priority,
      enabled: source.enabled,
      when: normalizeCondition(r.when),
      then: {
        decision: outcome.decision || r.then.decision,
        reason: outcome.reason,
        freeze: outcome.freeze,
      },
      stop: outcome.stop,
    });
  }
  return rules;
}

function aiResponseText(result: any): string {
  if (typeof result?.response === 'string') return result.response;
  const content = result?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  return JSON.stringify(result);
}

const GATEWAY_MODELS = [
  'reflection/beam-contributor',
  'subquadratic/subq-savant-1.4',
  'recursive/flint-v1.1',
];

const gatewayProviders = new Map<string, any>();

function gatewayProvider(apiKey: string): any {
  let provider = gatewayProviders.get(apiKey);
  if (!provider) {
    provider = createGateway({ apiKey });
    gatewayProviders.set(apiKey, provider);
  }
  return provider;
}

async function compileWithGateway(rule: any, apiKey: string, user: string, deadline: number): Promise<any | null> {
  const provider = gatewayProvider(apiKey);
  for (const modelId of GATEWAY_MODELS) {
    if (Date.now() >= deadline) return null;
    try {
      const result = await withTimeout(generateText({
        model: provider(modelId),
        instructions: 'You are a precise compiler. Return only syntactically valid JSON.',
        messages: [{ role: 'user', content: user }],
        maxOutputTokens: 1536,
      }), Math.max(1, deadline - Date.now()));
      const parsed = extractJson(result.text);
      const rules = validateCompiled({ rules: [parsed?.rules?.[0] || parsed] }, [rule]);
      if (rules?.length === 1) return rules[0];
    } catch (_) {
      // Try the next free Gateway model.
    }
  }
  return null;
}

const AI_CACHE = new Map<string, any>();

function cloneJson<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('AI compilation timed out')), ms)),
  ]);
}

export async function compileRuleWithAI(rule: any, ai: any, gatewayApiKey?: string): Promise<any | null> {
  if (!ai && !gatewayApiKey) return null;
  const cacheKey = rule.text;
  const cached = AI_CACHE.get(cacheKey);
  if (cached) return { id: rule.id, priority: rule.priority, enabled: rule.enabled, ...cloneJson(cached) };

  const user = `${LANGUAGE_BRIEF}
Compile this one rule. Keep the id exactly. Input rule JSON:
${JSON.stringify(rule)}
Return only the output JSON object.`;
  const deadline = Date.now() + 4500;
  const gatewayPromise = gatewayApiKey ? compileWithGateway(rule, gatewayApiKey, user, deadline) : Promise.resolve(null);
  for (let attempt = 0; ai && attempt < 1 && Date.now() < deadline; attempt++) {
    try {
      const result = await withTimeout(ai.run(MODEL, {
        messages: [
          { role: 'system', content: 'You are a precise compiler. Return only syntactically valid JSON.' },
          { role: 'user', content: user },
        ],
        temperature: 0,
        max_tokens: 1536,
      }), Math.max(1, deadline - Date.now()));
      const parsed = extractJson(aiResponseText(result));
      const rules = validateCompiled({ rules: [parsed?.rules?.[0] || parsed] }, [rule]);
      if (rules?.length === 1) {
        const semantic = { when: rules[0].when, then: rules[0].then, stop: rules[0].stop };
        if (AI_CACHE.size > 500) AI_CACHE.clear();
        AI_CACHE.set(cacheKey, cloneJson(semantic));
        return rules[0];
      }
    } catch (_) {
      // Use the remaining time for another attempt or the Gateway fallback.
    }
  }
  if (gatewayApiKey) {
    const gatewayRule = await gatewayPromise;
    if (gatewayRule) {
      const semantic = { when: gatewayRule.when, then: gatewayRule.then, stop: gatewayRule.stop };
      if (AI_CACHE.size > 500) AI_CACHE.clear();
      AI_CACHE.set(cacheKey, cloneJson(semantic));
      return gatewayRule;
    }
  }
  return null;
}

export async function compileRulesetWithAI(input: any, ai: any, gatewayApiKey?: string): Promise<any | null> {
  if (!ai) return null;
  const rules = await Promise.all((input.rules || []).map((rule: any) => compileRuleWithAI(rule, ai, gatewayApiKey)));
  if (rules.some((rule) => !rule)) return null;
  return { version: input.version, default: input.default, rules };
}
