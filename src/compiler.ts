function normalizeWhitespaceOutsideQuotes(text: string): string {
  let out = '';
  let quote = false;
  let pendingSpace = false;
  for (const ch of text) {
    if (ch === '"') {
      if (pendingSpace && out && !quote) out += ' ';
      pendingSpace = false;
      quote = !quote;
      out += ch;
    } else if (quote) {
      out += ch;
    } else if (/\s/.test(ch)) {
      pendingSpace = true;
    } else {
      if (pendingSpace && out) out += ' ';
      pendingSpace = false;
      out += ch;
    }
  }
  return out.trim();
}

function cleanText(text: string): string {
  let normalized = '';
  let quote = false;
  for (const ch of text) {
    if (ch === '"') {
      quote = !quote;
      normalized += ch;
    } else if (!quote && /[’‘]/.test(ch)) normalized += "'";
    else if (!quote && /[“”]/.test(ch)) normalized += '"';
    else normalized += ch;
  }
  return normalizeWhitespaceOutsideQuotes(normalized);
}

function stripWrapping(s: string): string {
  return s.trim().replace(/^[,;:\s]+|[,;:\s.]+$/g, '');
}

function scanSplitWord(s: string, word: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = false;
  let start = 0;
  const w = ` ${word} `;
  let pairedBoth = 0;
  let pairedEither = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"' && s[i - 1] !== '\\') quote = !quote;
    if (quote) continue;
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (depth === 0 && s.startsWith(' both ', i)) pairedBoth++;
    if (depth === 0 && s.startsWith(' either ', i)) pairedEither++;
    if (depth === 0 && s.startsWith(w, i)) {
      const rest = s.slice(i + w.length).trimStart().toLowerCase();
      // "or more" and "or less" are comparison operators, not logical OR.
      if (word === 'or' && (rest.startsWith('more') || rest.startsWith('less') || rest.startsWith('null') || rest.startsWith('district'))) continue;
      if (word === 'and' && rest.startsWith('whose time')) continue;
      if (word === 'and' && pairedBoth > 0) {
        pairedBoth--;
        continue;
      }
      if (word === 'or' && pairedEither > 0) {
        pairedEither--;
        continue;
      }
      parts.push(s.slice(start, i));
      i += w.length - 1;
      start = i + 1;
    }
  }
  if (!parts.length) return [s];
  parts.push(s.slice(start));
  return parts.map(stripWrapping).filter(Boolean);
}

function splitCommaList(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = false;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"' && s[i - 1] !== '\\') quote = !quote;
    if (quote) continue;
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if ((ch === ',' || ch === ';') && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts.map((p) => stripWrapping(p).replace(/^(?:and|or)\s+/i, '')).filter(Boolean);
}

function maskQuoted(text: string): string {
  let out = '';
  let quote = false;
  for (const ch of text) {
    if (ch === '"') {
      quote = !quote;
      out += ch;
    } else out += quote ? ' ' : ch;
  }
  return out;
}

function replaceOutsideQuotes(s: string, re: RegExp, replacement: string): string {
  let out = '';
  let outside = '';
  let quote = false;
  for (const ch of s) {
    if (ch === '"') {
      if (quote) {
        out += ch;
        quote = false;
      } else {
        out += outside.replace(re, replacement);
        outside = '';
        out += ch;
        quote = true;
      }
    } else if (quote) out += ch;
    else outside += ch;
  }
  return out + outside.replace(re, replacement);
}

function protectEventTypeLists(s: string): string {
  const enumTerm = '(?:transfers?|logins?|MFS cash-outs?|card payments?|bill payments?|device changes?|SIM swaps?|password resets?|beneficiary adds?|salary credits?|incoming remittances?|analyst verdicts?|rules updates?|session starts?|session ends?|BEFTN|NPSB|RTGS|INTERNAL|ELDERLY(?: customers?)?|STUDENTS?|SALARIED(?: customers?)?|BUSINESS(?: customers?)?|EXPAT_FAMILY|expat family(?: customers?)?|GENERAL(?: customers?)?|18-25|26-35|36-45|46-59|60\\+|ONLINE|POS|LEGIT|FRAUD)';
  const seriesOrPair = new RegExp(`\\b(${enumTerm}(?:\\s*,\\s*${enumTerm})*(?:\\s*,)?\\s+or\\s+${enumTerm})(?![\\w+])`, 'gi');
  let out = replaceOutsideQuotes(s, seriesOrPair, '($1)');
  out = replaceOutsideQuotes(out, /(?<![\w-])(-?\d+(?:\s*,\s*-?\d+)*(?:\s*,)?\s+or\s+-?\d+)(?![\w-])/g, '($1)');
  out = out.replace(/((?:"[^"]*")(?:\s*,\s*"[^"]*")*(?:\s*,)?\s+or\s+"[^"]*")/g, '($1)');
  return out;
}

function stripOutcome(text: string): { condition: string; decision: string; reason: string; freeze: boolean; stop: boolean } | null {
  const s = cleanText(text);
  const masked = maskQuoted(s);
  const dm = masked.match(/\b(approve|hold|decline)\b/i);
  if (!dm || dm.index === undefined) return null;
  const dw = dm[1].toLowerCase();
  const decision = dw === 'approve' ? 'APPROVE' : dw === 'hold' ? 'HOLD' : 'DECLINE';

  let reason = 'NONE';
  if (/account takeover/i.test(masked)) reason = 'ACCOUNT_TAKEOVER';
  else if (/mule activity/i.test(masked)) reason = 'MULE_ACTIVITY';
  else if (/social engineering scam/i.test(masked)) reason = 'SOCIAL_ENGINEERING_SCAM';
  else if (/card testing/i.test(masked)) reason = 'CARD_TESTING';
  else if (/dormant reactivation/i.test(masked)) reason = 'DORMANT_REACTIVATION';

  const freeze = /freeze the account/i.test(masked);
  const stop = /don't check any further rules|do not check any further rules/i.test(masked);

  let condition = '';
  const before = s.slice(0, dm.index);
  const after = s.slice(dm.index);

  // Outcome-first forms: "Decline it ... when/if <condition>."
  if (/^\s*(approve|hold|decline)\b/i.test(after) && stripWrapping(before) === '') {
    const m = after.match(/\b(?:when|if)\b\s+([\s\S]+)/i);
    condition = m ? m[1] : '';
  } else {
    // Condition-first forms: "If <condition>, then decline ..." or "When <condition>, hold ..."
    const thenMatch = before.match(/\bthen\s*$/i);
    condition = before;
    if (!thenMatch) {
      const commaThen = s.slice(0, dm.index).match(/([\s\S]*?)(?:,\s*then|,)\s*$/i);
      condition = commaThen ? commaThen[1] : before;
    }
  }

  condition = stripWrapping(condition);
  condition = condition.replace(/^(if|when|whenever)\s+/i, '');
  condition = condition.replace(/\s+then\s*$/i, '');
  condition = condition.replace(/\s*[.!?]?\s*(?:in that case|in that event|when that happens|when this happens|if that happens|if this happens)\s*$/i, '');
  // Remove terminal outcome-stop sentences accidentally included in outcome-first extraction.
  condition = condition.replace(/\.?\s*once that matches,?\s*(?:and\s*)?(?:(?:don't|do not) check any further rules|keep checking the rest)\.?$/i, '');
  condition = condition.replace(/\.?\s*(?:and\s+)?(?:don't|do not) check any further rules\.?$/i, '');
  condition = condition.replace(/\.?\s*(?:and\s+)?keep checking the rest\.?$/i, '');
  for (let i = 0; i < 3; i++) {
    const beforeCleanup = condition;
    condition = condition.replace(/\.?\s*(?:and\s+)?(?:don't|do not) check any further rules\.?$/i, '');
    condition = condition.replace(/\.?\s*(?:and\s+)?freeze the account\.?$/i, '');
    condition = stripWrapping(condition);
    if (condition === beforeCleanup) break;
  }
  condition = stripWrapping(condition);

  if (!condition) return null;
  return { condition, decision, reason, freeze, stop };
}

function parseScalar(raw: string): any {
  const x = raw.trim().replace(/[.;]+$/, '');
  const typedNumber = x.match(/^the number\s+(-?\d+)$/i);
  if (typedNumber) return Number(typedNumber[1]);
  const typedString = x.match(/^the string\s+"([\s\S]*)"$/i);
  if (typedString) return typedString[1];
  const typedBoolean = x.match(/^the boolean\s+(true|false)$/i);
  if (typedBoolean) return typedBoolean[1].toLowerCase() === 'true';
  if (/^true$/i.test(x)) return true;
  if (/^false$/i.test(x)) return false;
  if (/^null$/i.test(x)) return null;
  if (/^-?\d+$/.test(x)) return Number(x);
  const q = x.match(/^"([\s\S]*)"$/);
  if (q) return q[1];
  return x;
}

function parseList(text: string): any[] {
  if (/empty list/i.test(text)) return [];
  const opMatch = text.match(/(?:is|are)\s+(?:one|none)\s+of\s+([\s\S]+)$/i);
  const colon = text.indexOf(':');
  let body = opMatch ? opMatch[1] : colon >= 0 ? text.slice(colon + 1) : text;
  body = body.replace(/^\s*these(?:,\s*ignoring case)?\s*:?\s*/i, '');
  if (!body.includes('"')) {
    const firstQuote = text.indexOf('"');
    if (!opMatch && colon < 0 && firstQuote >= 0) body = text.slice(firstQuote);
  }
  body = stripWrapping(body);
  if (body.startsWith('(') && body.endsWith(')')) body = body.slice(1, -1);
  const pieces = splitCommaList(body).flatMap((part) => scanSplitWord(part, 'or'));
  return pieces.map(parseScalar);
}

function numericComparison(s: string): { op: string; value: number } | null {
  s = maskQuoted(s);
  const tests: Array<[RegExp, string]> = [
    [/\bat least\s+(-?\d+)\b(?!\s*(?:minutes|minute)\s+before)/i, 'gte'],
    [/(?<![\w-])(-?\d+)\s*(?:taka|times|time|minutes?\s+ago|minutes|minute|days?\s+ago|days?|percent|%)?\s+or more\b/i, 'gte'],
    [/\b(?:no more than|at most|not more than)\s+(-?\d+)\b/i, 'lte'],
    [/(?<![\w-])(-?\d+)\s*(?:taka|times|time|minutes?\s+ago|minutes|minute|days?\s+ago|days?|percent|%)?\s+or less\b/i, 'lte'],
    [/\bmore than\s+(-?\d+)\b/i, 'gt'],
    [/\bless than\s+(-?\d+)\b/i, 'lt'],
    [/\b(?:equal(?:\s+to)?|equals(?:\s+to)?)\s+(?:the number\s+)?(-?\d+)\b/i, 'eq'],
    [/\b(?:is|was|were|are)\s+exactly\s+(-?\d+)\b/i, 'eq'],
    [/\b(?:is|was|were|are|equals?)\s+(-?\d+)(?:\s*(?:taka|minutes?|days?|percent|%))?\s*$/i, 'eq'],
  ];
  for (const [re, op] of tests) {
    const m = s.match(re);
    if (m) return { op, value: Number(m[1]) };
  }
  return null;
}

function valueComparison(s: string): { op: string; value: any } | null {
  const plain = maskQuoted(s);
  if (/is missing or null|are missing or null|missing or null/i.test(plain)) return { op: 'is_missing', value: null };
  if (/contains any of these, ignoring case|contains any of an empty list/i.test(plain)) return { op: 'contains_any', value: parseList(s) };
  if (/is none of|are none of|none of an empty list/i.test(plain)) return { op: 'not_in', value: parseList(s) };
  if (/is one of|are one of|(?<!n)one of an empty list/i.test(plain)) return { op: 'in', value: parseList(s) };
  if (/is not equal to|is something other than|are not equal to/i.test(plain)) {
    if (/\bnull\b\s*$/i.test(plain)) return { op: 'neq', value: null };
    const q = s.match(/"([^"]*)"/);
    if (q) return { op: 'neq', value: q[1] };
    const n = s.match(/(-?\d+)(?:\s*(?:taka|minutes?|days?|percent|%))?\s*$/i);
    if (n) return { op: 'neq', value: Number(n[1]) };
    const typedNeq = s.match(/(?:the boolean\s+(true|false)|the number\s+(-?\d+)|the string\s+"([\s\S]*)")\s*$/i);
    if (typedNeq) return { op: 'neq', value: typedNeq[1] !== undefined ? typedNeq[1].toLowerCase() === 'true' : typedNeq[2] !== undefined ? Number(typedNeq[2]) : typedNeq[3] };
    const b = plain.match(/\b(true|false)\s*$/i);
    if (b) return { op: 'neq', value: b[1].toLowerCase() === 'true' };
  }
  const typedEq = s.match(/\b(?:is|was|were|are|equals?|equal(?:\s+to)?)\s+(the boolean\s+(?:true|false)|the number\s+-?\d+|the string\s+"[\s\S]*")\s*$/i);
  if (typedEq) return { op: 'eq', value: parseScalar(typedEq[1]) };
  const nc = numericComparison(s);
  if (nc) return nc;
  if (/\b(?:is|was|were|are|equals?|equal(?:\s+to)?)\s+null\b/i.test(plain)) return { op: 'eq', value: null };
  if (/\b(?:is|was|were|are|equals?|equal(?:\s+to)?)\s+true\b/i.test(plain)) return { op: 'eq', value: true };
  if (/\b(?:is|was|were|are|equals?|equal(?:\s+to)?)\s+false\b/i.test(plain)) return { op: 'eq', value: false };
  const quoted = [...s.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  if (quoted.length) return { op: 'eq', value: quoted[quoted.length - 1] };
  return null;
}

function leaf(fact: string, cmp: { op: string; value: any } | null) {
  if (!cmp) return null;
  return { fact, op: cmp.op, value: cmp.value };
}

function unknownLeaf(s: string) {
  return leaf('unknown.concept', valueComparison(s) || { op: 'eq', value: true });
}

function windowOf(s: string): number | null {
  const m = s.match(/(?:in|during|over)\s+(?:the\s+)?(?:past\s+|previous\s+)?(\d+)\s+minutes?\s+(?:before|prior to|leading up to)/i);
  if (m) return Number(m[1]);
  const last = s.match(/(?:in|during|over)\s+(?:the\s+)?(?:past|previous|last)\s+(\d+)\s+minutes?/i);
  return last ? Number(last[1]) : null;
}

function featureNumeric(s: string, fact: string) {
  return leaf(fact, numericComparison(s) || valueComparison(s));
}

function tailFeatureNumeric(s: string, fact: string) {
  const boundary = /before this (?:event|one)/i.exec(s);
  let tail = boundary ? s.slice(boundary.index + boundary[0].length) : s;
  if (!boundary) {
    const matches = [...s.matchAll(/\b(?:is|are|was|were)\b/gi)];
    const last = matches[matches.length - 1];
    tail = last && last.index !== undefined ? s.slice(last.index) : s;
  }
  return leaf(fact, numericComparison(tail) || valueComparison(tail));
}

function sameAsHome(s: string) {
  const plain = maskQuoted(s);
  if (/home|usual city|usual district|usual place|home geo/i.test(plain)) {
    const cmp = valueComparison(s);
    if (cmp) return leaf('txn.geo_is_home', cmp);
    if (/not|outside|away from|different|other than/i.test(plain)) return { fact: 'txn.geo_is_home', op: 'eq', value: false };
    return { fact: 'txn.geo_is_home', op: 'eq', value: true };
  }
  return null;
}

function enumValueFromWords(s: string): any {
  const x = s.toLowerCase();
  if (/\blegit\b/.test(x)) return 'LEGIT';
  if (/\bfraud\b/.test(x)) return 'FRAUD';
  if (/\brtgs\b/.test(x)) return 'RTGS';
  if (/\bnpsb\b/.test(x)) return 'NPSB';
  if (/\bbeftn\b/.test(x)) return 'BEFTN';
  if (/\binternal\b/.test(x)) return 'INTERNAL';
  if (/elderly/.test(x)) return 'ELDERLY';
  if (/student/.test(x)) return 'STUDENT';
  if (/salaried/.test(x)) return 'SALARIED';
  if (/business/.test(x)) return 'BUSINESS';
  if (/expat_family|expat family/.test(x)) return 'EXPAT_FAMILY';
  if (/general/.test(x)) return 'GENERAL';
  if (/aged 60 or more|age band 60\+|60\+/.test(x)) return '60+';
  if (/18-25|18 to 25/.test(x)) return '18-25';
  if (/26-35|26 to 35/.test(x)) return '26-35';
  if (/36-45|36 to 45/.test(x)) return '36-45';
  if (/46-59|46 to 59/.test(x)) return '46-59';
  if (/\bonline\b/.test(x)) return 'ONLINE';
  if (/\bpos\b|point of sale/.test(x)) return 'POS';
  return undefined;
}

function eventTypeValue(s: string): any {
  const x = s.toLowerCase();
  if (/mfs cash-out|cash-out/.test(x)) return 'MFS_CASHOUT';
  if (/card payment/.test(x)) return 'CARD_TXN';
  if (/bill payment/.test(x)) return 'BILL_PAY';
  if (/salary credit/.test(x)) return 'SALARY_CREDIT';
  if (/incoming remittance|remittance/.test(x)) return 'REMITTANCE_IN';
  if (/beneficiary add/.test(x)) return 'BENEFICIARY_ADD';
  if (/device change/.test(x)) return 'DEVICE_CHANGE';
  if (/sim swap/.test(x)) return 'SIM_SWAP';
  if (/password reset/.test(x)) return 'PASSWORD_RESET';
  if (/analyst verdict/.test(x)) return 'ANALYST_VERDICT';
  if (/login|log in/.test(x)) return 'LOGIN';
  if (/transfer/.test(x)) return 'TRANSFER';
  return undefined;
}

function hasComplexEnumOperator(x: string): boolean {
  return /not equal to|something other than|is one of|are one of|is none of|are none of/.test(x);
}

function normalizeEnumValueForFact(fact: string, value: any): any {
  if (typeof value !== 'string') return value;
  if (fact === 'event.type') {
    return eventTypeValue(value) || value.toUpperCase().replace(/\s+|-/g, '_');
  }
  if (fact === 'event.customer.age_band') {
    if (/aged 60 or more|60\+/.test(value.toLowerCase())) return '60+';
    return ['18-25', '26-35', '36-45', '46-59', '60+'].includes(value) ? value : value;
  }
  if (fact === 'event.customer.segment') return enumValueFromWords(value) || value.toUpperCase().replace(/\s+|-/g, '_');
  if (fact === 'event.rail' || fact === 'event.entry_mode' || fact === 'event.verdict') {
    return enumValueFromWords(value) || value.toUpperCase().replace(/\s+|-/g, '_');
  }
  return value;
}

function enumAwareLeaf(s: string, fact: string) {
  if (fact === 'event.customer.age_band' && /aged 60 or more|age band 60\+|60\+/.test(s.toLowerCase()) && !/\(|not equal|something other|one of|none of/.test(s.toLowerCase())) {
    return { fact, op: 'eq', value: '60+' };
  }
  if (/not equal to|something other than/.test(s.toLowerCase())) {
    const masked = maskQuoted(s);
    const tail = masked.match(/(?:not equal to|something other than)\s+([\s\S]+)$/i)?.[1] || masked;
    const enumValue = fact === 'event.type' ? eventTypeValue(tail) : enumValueFromWords(tail);
    if (enumValue !== undefined) return { fact, op: 'neq', value: enumValue };
  }
  const grouped = s.match(/\(([^()]+)\)/);
  if (grouped) {
    const pieces = splitCommaList(grouped[1]).flatMap((part) => scanSplitWord(part, 'or'));
    const mapper = fact === 'event.type' ? eventTypeValue : enumValueFromWords;
    const values = pieces.map(mapper);
    if (pieces.length > 1 && values.every((value) => value !== undefined)) {
      return { fact, op: /none of/i.test(s) ? 'not_in' : 'in', value: values };
    }
  }
  const cmp = valueComparison(s);
  if (cmp) {
    const out = { ...cmp };
    const quoted = new Set([...s.matchAll(/"([^"]*)"/g)].map((m) => m[1]));
    const normalizeItem = (item: any) => quoted.has(item) ? item : normalizeEnumValueForFact(fact, item);
    if (Array.isArray(out.value)) out.value = out.value.map(normalizeItem);
    else out.value = normalizeItem(out.value);
    return leaf(fact, out);
  }
  const value = fact === 'event.type' ? eventTypeValue(s) : enumValueFromWords(s);
  if (value !== undefined) return { fact, op: 'eq', value };
  return null;
}

function semanticLeaf(raw: string): any {
  const s = stripWrapping(raw).replace(/^that\s+/i, '');
  const x = maskQuoted(s).toLowerCase();

  if (/^all of an empty list of conditions are met/.test(x)) return { all: [] };
  if (/^(?:any|one) of an empty list of conditions/.test(x)) return { any: [] };

  // Exact semantic shortcuts whose wording implies a boolean comparison. Do not
  // steal aggregate feature phrases such as sums to new payees.
  if (/whether\s+(?:the\s+)?payee is new/.test(x)) return leaf('counterparty.is_new', valueComparison(s) || { op: 'eq', value: true });
  const featureLike = /sum|total|\bnumber\s+of\b|\bcount\b|largest|maximum|biggest|in the \d+ minutes|before this one|before this event/.test(x);
  const excludesCurrent = /current event does not count|current event (?:is )?not counting|current event (?:is )?excluded|this event does not count|does not count the current|excluding this|not counting this|not including this/.test(x);
  const includesCurrent = !excludesCurrent && /current event (?:also )?(?:counts|counting|is counted)|this event (?:also )?counts|including this|include this|counting this|this one included/.test(x);
  if (!featureLike && /payee[^\n]*(?:never paid before|has not paid|have not paid)|not paid (?:this|the) payee(?: account)?|never paid (?:this|the) payee(?: account)?|never paid before|new payee|payee(?: account)? is new/.test(x)) {
    return { fact: 'counterparty.is_new', op: 'eq', value: true };
  }
  if (!featureLike && (/payee(?: account)? is not new|not a new payee|not the first time[^\n]*paid|(?:has|have) paid (?:this|the) payee(?: account)? before|payee[^\n]*(?:has been paid|have paid|they paid)[^\n]*before/.test(x) && !/never|not paid/.test(x))) {
    return { fact: 'counterparty.is_new', op: 'eq', value: false };
  }
  if (/confirmed[^\n]*(?:fraud|fraudster)|(?:fraud|fraudster)[^\n]*confirmed/.test(x)) {
    const negative = /not confirmed|never confirmed|has not been confirmed|have not been confirmed|has not confirmed|have not confirmed/.test(x);
    return leaf('counterparty.confirmed_fraud', valueComparison(s) || { op: 'eq', value: !negative });
  }

  // Minutes-since features.
  const minutesSinceWording = /minutes?\s+ago|minutes?[^\n]{0,35}\bsince|minutes?\s+from|minutes?\s+(?:have|has)\s+passed\s+since|whole minutes/.test(x);
  if (/sim/.test(x) && (minutesSinceWording || /latest sim/.test(x))) return featureNumeric(s, 'f.mins_since_sim_swap');
  if (/password reset/.test(x) && minutesSinceWording) return featureNumeric(s, 'f.mins_since_reset');
  if ((/device change|changed device/.test(x) && (minutesSinceWording || /time since|how long since/.test(x))) || (/time since/.test(x) && /changed device|device change/.test(x))) return featureNumeric(s, 'f.mins_since_device_change');
  const loginWording = /\blog ?ins?\b|\blogged in\b/.test(x);
  const successFalseWording = /success\s+(?:equals?|is|was)\s+false|failed(?:\s+to)?\s+log ?in|failed login/.test(x);
  const successTrueWording = /success\s+(?:equals?|is|was)\s+true|successful(?:ly)?[^\n]*log ?in|last logged in/.test(x);
  if (loginWording && successFalseWording && minutesSinceWording && !/times? in/.test(x)) return featureNumeric(s, 'f.mins_since_fail');
  if (loginWording && successTrueWording && minutesSinceWording) return featureNumeric(s, 'f.mins_since_login');
  if ((/outgoing payment/.test(x) || (/latest[^\n]*(?:transfer|cash-out|card payment|bill payment)/.test(x) && /same account/.test(x))) && minutesSinceWording && !/in the \d+ minutes/.test(x)) return featureNumeric(s, 'f.mins_since_out');

  // Device-specific failed logins must win over customer failed-login features.
  if (/same device/.test(x) && (/failed/.test(x) || /success\s+(?:equals?|is|was)\s+false/.test(x)) && windowOf(s) === 30) return featureNumeric(s, 'f.dev_fail_30m');

  // Failed-login count windows.
  const failedLoginCount = (/failed (?:to )?log ?in|failed login/.test(x) || (/\blogins?\b/.test(x) && /success\s+(?:equals?|is|was)\s+false/.test(x))) && /\b(?:times?|count|number)\b/.test(x);
  if (failedLoginCount) {
    const w = windowOf(s);
    if (!includesCurrent) {
      if (w === 25) return featureNumeric(s, 'f.failed_25m');
      if (w && [20, 30, 45, 60].includes(w)) return featureNumeric(s, `f.failed_logins_${w}m`);
    }
    return unknownLeaf(s);
  }

  // New-payee transfer sums must win before generic outgoing-payment sums.
  const newPayeeSumWording = /new payee|never paid|not paid (?:this|the) payee|first_seen is missing|first seen.*missing|null/.test(x) && /sum|total|amount/.test(x) && windowOf(s);
  if (newPayeeSumWording) {
    if (newPayeeSumWording === 90 && !includesCurrent) return featureNumeric(s, 'f.out_new_sum_90m');
    return unknownLeaf(s);
  }

  // Outgoing payment counts and sums.
  const outgoingList = /transfers?,\s*mfs cash-outs?,\s*card payments?\s*,?\s*(?:or|and)\s*bill payments?/.test(x);
  const outgoingFeatureContext = /outgoing payments?/.test(x) || (outgoingList && /same account|before this|minutes?\s+before|minutes?\s+prior/.test(x));
  if (outgoingFeatureContext) {
    const w = windowOf(s);
    const featureText = x
      .replace(/current event (?:also )?(?:counts|counting)(?: if it qualifies)?/g, 'current event')
      .replace(/current event (?:is )?(?:not counting|does not count)/g, 'current event')
      .replace(/does not count the current event/g, 'current event')
      .replace(/not counting this|not including this|excluding this|including this|include this|counting this/g, ' ');
    const countLike = /\b(?:number|count|times)\b/.test(featureText) || (/payments?/.test(featureText) && !/sum|total|combined|amount/.test(featureText));
    const sumLike = /sum|combined|total amount|amount/.test(featureText) && !/\b(?:number|count|times)\b/.test(featureText);
    if (sumLike && w) {
      if (includesCurrent && w === 30) return featureNumeric(s, 'f.out_sum_30m_inc');
      if (!includesCurrent && [15, 30, 60, 90].includes(w)) return featureNumeric(s, `f.out_sum_${w}m`);
    }
    if (countLike && w && !includesCurrent) {
      if (w === 60) return featureNumeric(s, 'f.out_cnt_60m');
      if ([10, 15, 20, 25, 30].includes(w)) return featureNumeric(s, `f.out_count_${w}m`);
    }
    return unknownLeaf(s);
  }

  // Common count/max features.
  if (/bill payments?/.test(x) && windowOf(s) === 20) return includesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.bills_20m');
  if (/card payments?/.test(x) && /largest|maximum|biggest/.test(x)) {
    const w = windowOf(s);
    if (w === 120) return excludesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.card_max_120m');
    if (w === 30) return includesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.card_max_30m');
  }
  if (/card payments?/.test(x) && /small|at most 100|no more than 100|100 taka or less/.test(x) && windowOf(s) === 10) return includesCurrent ? unknownLeaf(s) : tailFeatureNumeric(s, 'f.small_card_10m');
  if (/card payments?/.test(x)) {
    const w = windowOf(s);
    if (!includesCurrent) {
      if (w === 5) return featureNumeric(s, 'f.card_cnt_5m');
      if (w === 10) return featureNumeric(s, 'f.card_count_10m');
      if (w === 15) return featureNumeric(s, 'f.card_txn_15m');
      if (w === 30) return featureNumeric(s, 'f.card_30m');
    }
  }
  if (/cash-outs?/.test(x) && /largest|maximum|biggest/.test(x) && windowOf(s) === 45) return includesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.cash_max_45m');
  if (/cash-outs?/.test(x) && /different values|different agents|number of agents|agent/.test(x) && windowOf(s) === 90) return excludesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.agents_90m');
  if (/cash-outs?/.test(x)) {
    const w = windowOf(s);
    if (!includesCurrent) {
      if (w === 10 && /same account|account/.test(x)) return featureNumeric(s, 'f.cashouts_10m');
      if (w === 60 && /same customer|customer/.test(x)) return featureNumeric(s, 'f.cash_count_60m');
    }
  }
  if (/largest|maximum|biggest/.test(x) && /transfer/.test(x) && !/cash-out|card payment|bill payment/.test(x) && windowOf(s) === 60) return includesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.tr_max_60m');
  if (/largest|maximum|biggest/.test(x) && /transfer/.test(x) && !/cash-out|card payment|bill payment/.test(x) && windowOf(s)) return unknownLeaf(s);
  if (/new payee|never paid|not paid this payee|first_seen is missing|first seen.*missing|null/.test(x) && /sum|total/.test(x) && windowOf(s) === 90) return includesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.out_new_sum_90m');
  if (/new payee|never paid|not paid this payee|first_seen is missing|first seen.*missing|null/.test(x) && /sum|total/.test(x) && windowOf(s)) return unknownLeaf(s);
  if (/risk score|risk rating|risk level|fraud score/.test(x)) return unknownLeaf(s);
  if (/card payments?/.test(x) && windowOf(s) && /number|count|times|largest|maximum|biggest|small|amount/.test(x)) return unknownLeaf(s);
  if (/cash-outs?/.test(x) && !/transfer|device/.test(x) && windowOf(s) && /number|count|times|largest|maximum|biggest|different|agent/.test(x)) return unknownLeaf(s);
  if (/bill payments?/.test(x) && windowOf(s) && /number|count|times/.test(x)) return unknownLeaf(s);

  // Distinct sender/payer/device features.
  const w = windowOf(s);
  if (/different values of.*account|different senders|different payer|sender accounts?/.test(x) && /payee/.test(x)) {
    if (w === 15) return excludesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.senders_15m');
    if (w === 30) return excludesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.cp_senders_30m');
    if (w === 60) {
      if (includesCurrent) return featureNumeric(s, 'f.senders_to_cp_60m');
      return featureNumeric(s, 'f.payers_60m');
    }
    if (w) return unknownLeaf(s);
  }
  if (/different people|different customers|different values of(?: the)? customers?/.test(x) && /device/.test(x) && w === 60) return includesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.dev_people_60m');
  if (/different devices|different values of(?: the)? devices?/.test(x) && w === 60) return includesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.devices_60m');
  if (/same device/.test(x) && /at least 10000|10000 taka or more/.test(x) && w === 60 && /transfer|cash-out/.test(x)) return includesCurrent ? unknownLeaf(s) : tailFeatureNumeric(s, 'f.dev_big_60m');
  if (/amount/.test(x) && /same customer/.test(x) && w === 60 && /sum|total/.test(x)) return includesCurrent ? unknownLeaf(s) : featureNumeric(s, 'f.cust_amt_60m');
  if (/different people|different customers|different values of(?: the)? customers?/.test(x) && /device/.test(x) && w) return unknownLeaf(s);
  if (/different devices|different values of(?: the)? devices?/.test(x) && w) return unknownLeaf(s);
  if (/same device/.test(x) && /at least 10000|10000 taka or more/.test(x) && w && /transfer|cash-out/.test(x)) return unknownLeaf(s);
  if (/amount/.test(x) && /same customer/.test(x) && w && /sum|total/.test(x)) return unknownLeaf(s);

  // Latest string facts.
  if (/latest|last|most recent/.test(x)) {
    if (/memo/.test(x) && /cash-out|outgoing/.test(x)) return leaf('f.last_out_memo', valueComparison(s));
    if (/memo/.test(x)) return leaf('f.last_memo', valueComparison(s));
    if (/reset method/.test(x) || (/method/.test(x) && /password reset/.test(x))) return leaf('f.last_reset_method', valueComparison(s));
    if (/new device/.test(x)) return leaf('f.new_device', valueComparison(s));
  }

  // Counterparty facts.
  if (/minutes?/.test(x) && /beneficiary/.test(x) && /added|adds?/.test(x)) return featureNumeric(s, 'counterparty.mins_since_beneficiary_add');
  if (/minutes? since.*beneficiary|beneficiary.*minutes?/.test(x)) return featureNumeric(s, 'counterparty.mins_since_beneficiary_add');
  if (/first_seen_days|first paid this payee\s+\d+\s+days?\s+ago|days ago.*first paid|days since.*first paid|how many days.*first paid|calendar days.*first paid/.test(x)) return featureNumeric(s, 'counterparty.first_seen_days');
  if (/date[^\n]*first paid|first paid[^\n]*date|first seen|first_seen/.test(x)) return leaf('event.counterparty.first_seen', valueComparison(s));

  // Built-ins.
  if (/available balance|could still spend|account balance|balance/.test(x)) return leaf('account.balance', valueComparison(s));
  if (/hour.*dhaka|dhaka.*hour|hour of|clock.*hour/.test(x)) return leaf('txn.hour', valueComparison(s));
  const homeFieldWording = /customer(?:'s)?\s+(?:home geo|usual city|usual district|usual place)|(?:home geo|usual city|usual district|usual place)\s+of\s+(?:the\s+)?customer|customer(?:'s)?\s+(?:usually\s+)?lives\s+in/.test(x);
  if (homeFieldWording && (/missing or null|one of|none of|not equal|something other|"/.test(x))) {
    return leaf('event.customer.home_geo', valueComparison(s));
  }
  if (/^(?:the\s+)?(?:customer(?:'s)?|their)\s+(?:home geo|usual city|usual district|usual place)\b/.test(x) || /^(?:the\s+)?(?:home geo|usual city|usual district|usual place)\s+(?:is|was|are|equals?)/.test(x)) {
    return leaf('event.customer.home_geo', valueComparison(s));
  }
  const home = sameAsHome(s);
  if (home) return home;
  if (/percent|percentage|%/.test(x) && /monthly/.test(x)) return leaf('txn.amount_pct_of_monthly_avg', valueComparison(s));

  // Event field and enum-ish comparisons.
  if ((/event type|type of (?:this )?event|event's type|event is an?|event is one of|event is none of|this(?: one)? is an?|it's an?|it is an?|payment is an?|transaction is an?/.test(x) || /\b(?:is|are|was|were)\s+(?:(?:a|an)\s+)?(?:transfer|login|mfs cash-out|card payment|bill payment|device change|sim swap|password reset|beneficiary add|salary credit|incoming remittance|analyst verdict)\b/.test(x)) && (eventTypeValue(s) || hasComplexEnumOperator(x))) {
    return enumAwareLeaf(s, 'event.type');
  }
  if (/amount/.test(x) && !/average monthly|monthly outgoing/.test(x)) {
    if (/in the \d+ minutes|earlier|latest|sum|total|\bnumber\s+of\b|count|largest|maximum|biggest|same account|same customer|same card|same device/.test(x)) return null;
    return leaf('event.amount', valueComparison(s));
  }
  if (/rail/.test(x) || /sent by|transfer rail/.test(x)) {
    return enumAwareLeaf(s, 'event.rail');
  }
  if (/account age|age of the account|account's age|days since (?:the )?account was opened|account was opened|account is \d+ days? old|account is only \d+ days? old/.test(x)) return leaf('event.customer.account_age_days', valueComparison(s));
  if (/age band|aged|\bage\b/.test(x)) {
    return enumAwareLeaf(s, 'event.customer.age_band');
  }
  if (/segment/.test(x) || /customer[^.]*\b(?:is|are|was|were)\s+(?:(?:a|an)\s+)?(?:elderly|student|salaried|business|expat family|general)\b|\b(?:elderly|student|salaried|business|expat family|general)\s+customers?/.test(x)) {
    return enumAwareLeaf(s, 'event.customer.segment');
  }
  if (/last active|inactive for|dormant for|not been active|been inactive|last activity/.test(x)) return leaf('event.customer.last_active_days', valueComparison(s));
  if (/average monthly|avg_monthly/.test(x)) return leaf('event.customer.avg_monthly_out', valueComparison(s));
  if (/memo|free text/.test(x)) return leaf('event.memo', valueComparison(s));
  if (/merchant(?:'s)? category|what the merchant sells/.test(x)) return leaf('event.merchant.category', valueComparison(s));
  if (/merchant(?:'s)? country/.test(x)) return leaf('event.merchant.country', valueComparison(s));
  if (/merchant/.test(x)) return leaf('event.merchant.id', valueComparison(s));
  if (/biller category|kind of bill/.test(x)) return leaf('event.biller_category', valueComparison(s));
  if (/source country|remittance came from/.test(x)) return leaf('event.source_country', valueComparison(s));
  if (/salary.*source|who paid the salary/.test(x)) return leaf('event.source', valueComparison(s));
  if (/entry mode|online|pos\b|point of sale/.test(x)) {
    return enumAwareLeaf(s, 'event.entry_mode');
  }
  if (/ref_seq|reference seq|earlier seq|verdict is about/.test(x)) return leaf('event.ref_seq', valueComparison(s));
  if (/verdict/.test(x)) return enumAwareLeaf(s, 'event.verdict');
  if (/(?:own account|customer(?:'s)? account|account id|the account)[^\n]*(?:is|was|are|equals?|is one of|is none of|is missing)/.test(x) && !/payee|counterparty|balance|age|outgoing|minutes|before this/.test(x)) {
    return leaf('event.account_id', valueComparison(s));
  }
  if (/beneficiary account|account saved as a payee/.test(x)) return leaf('event.beneficiary.account_id', valueComparison(s));
  if (/beneficiary bank|saved payee(?:'s)? bank/.test(x)) return leaf('event.beneficiary.bank', valueComparison(s));
  if (/beneficiary name|saved payee(?:'s)? name/.test(x)) return leaf('event.beneficiary.name', valueComparison(s));
  if (/payee bank|counterparty bank/.test(x)) return leaf('event.counterparty.bank', valueComparison(s));
  if (/payee name|counterparty name/.test(x)) return leaf('event.counterparty.name', valueComparison(s));
  if (/payee account|counterparty account/.test(x)) {
    if (/\bsender\b|\bpayer\b|different|\bnumber\b|\bcount\b|minutes|before this/.test(x)) return null;
    return leaf('event.counterparty.account_id', valueComparison(s));
  }
  if (/first_seen|first seen/.test(x)) return leaf('event.counterparty.first_seen', valueComparison(s));
  if (/device before (?:the )?change|old device/.test(x)) return leaf('event.old_device_id', valueComparison(s));
  if (/device after (?:the )?change|new device/.test(x)) return leaf('event.new_device_id', valueComparison(s));
  if (/device/.test(x)) {
    if (/different|number|count|minutes|before this|same device|latest|earlier/.test(x)) return null;
    return leaf('event.device_id', valueComparison(s));
  }
  if (/\b(?:geo|city|district|place)\b|where this event was made/.test(x)) return leaf('event.geo', valueComparison(s));
  if (/agent/.test(x)) {
    if (/different|number|count|minutes|before this/.test(x)) return unknownLeaf(s);
    return leaf('event.agent_id', valueComparison(s));
  }
  if (/card/.test(x)) {
    if (/payment|number|count|minutes|before this|same card|largest|maximum|biggest/.test(x)) return null;
    return leaf('event.card_id', valueComparison(s));
  }
  if (/reset method|method|how the password was reset/.test(x)) return leaf('event.method', valueComparison(s));
  if (/login|log ?in|success/.test(x) && /succeeded|success|worked|work|failed/.test(x)) {
    const cmp = valueComparison(s);
    if (cmp) return leaf('event.success', cmp);
    if (/\bnot\b|did not|didn't|failed/.test(x)) return { fact: 'event.success', op: 'eq', value: false };
    if (/succeeded|worked|successful|was successful/.test(x)) return { fact: 'event.success', op: 'eq', value: true };
  }
  if (/success|login worked/.test(x)) return leaf('event.success', valueComparison(s));
  if (/\bcustomer(?:'s)?\s+(?:id|identifier)\b/.test(x) || /the customer is\s+"/.test(x)) return leaf('event.customer.id', valueComparison(s));

  return null;
}

function parseCondition(raw: string): any {
  let s = stripWrapping(raw);
  if (!s) return null;
  s = s.replace(/^(?:on top of both of those|on top of those|additionally)\s+/i, '');
  s = protectEventTypeLists(s);

  if (/^it is not the case that\s+/i.test(s)) {
    const child = parseCondition(s.replace(/^it is not the case that\s+/i, ''));
    return child ? { not: child } : null;
  }
  if (/^all of an empty list of conditions are met/i.test(s)) return { all: [] };
  if (/^(?:any|one) of an empty list of conditions/i.test(s)) return { any: [] };

  const spoken = s.match(/^(?:(?:\d+|two|three|four|five|six|seven|eight|nine|ten) things(?: come together)?|all of these|all of the following|any one of these|any of these|any one of the following)\s*:\s*([\s\S]+)$/i);
  if (spoken) {
    const any = /^any/i.test(spoken[0]);
    const children = splitCommaList(spoken[1]).map(parseCondition);
    if (children.some((c) => !c)) return null;
    return any ? { any: children } : { all: children };
  }

  if (/^both\s+/i.test(s)) {
    const rest = s.replace(/^both\s+/i, '');
    const orParts = scanSplitWord(rest, 'or');
    if (orParts.length > 1 && scanSplitWord(orParts[0], 'and').length > 1) {
      const children = orParts.map(parseCondition);
      return children.some((c) => !c) ? null : { any: children };
    }
    const parts = scanSplitWord(rest, 'and');
    if (parts.length > 1) {
      const children = parts.map(parseCondition);
      return children.some((c) => !c) ? null : { all: children };
    }
  }
  if (/^either\s+/i.test(s)) {
    const rest = s.replace(/^either\s+/i, '');
    const andParts = scanSplitWord(rest, 'and');
    if (andParts.length > 1 && scanSplitWord(andParts[0], 'or').length > 1) {
      const children = andParts.map(parseCondition);
      return children.some((c) => !c) ? null : { all: children };
    }
    const parts = scanSplitWord(rest, 'or');
    if (parts.length > 1) {
      const children = parts.map(parseCondition);
      return children.some((c) => !c) ? null : { any: children };
    }
  }

  const andParts = scanSplitWord(s, 'and');
  if (andParts.length > 1) {
    const children = andParts.map(parseCondition);
    return children.some((c) => !c) ? null : { all: children };
  }
  const orParts = scanSplitWord(s, 'or');
  if (orParts.length > 1) {
    const children = orParts.map(parseCondition);
    return children.some((c) => !c) ? null : { any: children };
  }

  return semanticLeaf(s);
}

export function compileRuleText(text: string): any | null {
  const parts = stripOutcome(text);
  if (!parts) return null;
  const when = parseCondition(parts.condition);
  if (!when) return null;
  return {
    when,
    then: { decision: parts.decision, reason: parts.reason, freeze: parts.freeze },
    stop: parts.stop,
  };
}

export function compileRuleAsMissing(text: string): any {
  const parts = stripOutcome(text);
  if (!parts) {
    return {
      when: { fact: 'unknown.concept', op: 'eq', value: true },
      then: { decision: 'APPROVE', reason: 'NONE', freeze: false },
      stop: false,
    };
  }
  return {
    when: { fact: 'unknown.concept', op: 'eq', value: true },
    then: { decision: parts.decision, reason: parts.reason, freeze: parts.freeze },
    stop: parts.stop,
  };
}

export function compileRuleset(input: any): any | null {
  try {
    const rules = [];
    for (const r of input.rules || []) {
      const c = compileRuleText(r.text);
      if (!c) return null;
      rules.push({ id: r.id, priority: r.priority, enabled: r.enabled, ...c });
    }
    return {
      version: input.version,
      default: input.default,
      rules,
    };
  } catch (_) {
    return null;
  }
}

export const compilerInternals = { stripOutcome, parseCondition, semanticLeaf, numericComparison, valueComparison };
