export function isObject(value: any): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function deepEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  if (typeof a === 'object') {
    const ak = Object.keys(a);
    const bk = Object.keys(b);
    if (ak.length !== bk.length) return false;
    for (const key of ak) {
      if (!(key in b) || !deepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

export function clone<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

export function getPath(obj: any, dotted: string): any {
  let cur = obj;
  for (const part of dotted.split('.')) {
    if (!isObject(cur) || !Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = cur[part];
    if (cur === undefined || cur === null) return undefined;
  }
  return cur;
}

export function parseTs(ts: string): number {
  return Date.parse(ts);
}

export function minutesBetween(laterIso: string, earlierIso: string): number {
  return Math.floor((parseTs(laterIso) - parseTs(earlierIso)) / 60000);
}

export function inWindow(eventTs: string, currentTs: string, minutes: number): boolean {
  const t = parseTs(currentTs);
  const x = parseTs(eventTs);
  return x >= t - minutes * 60000 && x <= t;
}

export function distinctKey(value: any): string {
  return `${typeof value}:${JSON.stringify(value)}`;
}

export function jsonResponse(body: any, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

export function ackBody() {
  return { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] };
}
