import { DurableObject } from 'cloudflare:workers';
import { Hono } from 'hono';
import { compileRulesetWithAI } from './ai-compiler';
import { SessionCoordinator } from './engine';
import { isObject, jsonResponse } from './util';


function snapshotCoordinator(coordinator: SessionCoordinator) {
  const state: any = coordinator.state;
  return {
    nextSeq: coordinator.nextSeq,
    results: [...coordinator.results.entries()],
    givenUp: [...coordinator.givenUp],
    state: {
      started: state.started,
      config: state.config,
      accounts: [...state.accounts.entries()],
      openHolds: [...state.openHolds.entries()],
      confirmedFraud: [...state.confirmedFraud],
      holdUse: [...state.holdUse.entries()],
      history: state.history,
      processed: [...state.processed.entries()],
      ruleset: state.ruleset,
    },
  };
}

function restoreCoordinator(coordinator: SessionCoordinator, snapshot: any) {
  coordinator.nextSeq = snapshot.nextSeq;
  coordinator.results = new Map(snapshot.results || []);
  coordinator.givenUp = new Set(snapshot.givenUp || []);
  const state: any = coordinator.state;
  state.started = snapshot.state.started;
  state.config = snapshot.state.config;
  state.accounts = new Map(snapshot.state.accounts || []);
  state.openHolds = new Map(snapshot.state.openHolds || []);
  state.confirmedFraud = new Set(snapshot.state.confirmedFraud || []);
  state.holdUse = new Map(snapshot.state.holdUse || []);
  state.history = snapshot.state.history || [];
  state.processed = new Map(snapshot.state.processed || []);
  state.ruleset = snapshot.state.ruleset;
}

export interface Env {
  NIGHT_SESSION: DurableObjectNamespace<NightSessionDO>;
  AI: any;
  AI_GATEWAY_API_KEY?: string;
}

export class NightSessionDO extends DurableObject<Env> {
  coordinator: SessionCoordinator;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.coordinator = new SessionCoordinator(env.AI, env.AI_GATEWAY_API_KEY);
    ctx.blockConcurrencyWhile(async () => {
      try {
        const snapshot = await ctx.storage.get('snapshot');
        if (snapshot) restoreCoordinator(this.coordinator, snapshot);
      } catch (_) {}
    });
  }

  async fetch(request: Request): Promise<Response> {
    const event = await request.json();
    const result = await this.coordinator.handle(event);
    if (result.status === 200 || result.status === 422) {
      try {
        await this.ctx.storage.put('snapshot', snapshotCoordinator(this.coordinator));
      } catch (_) {}
    }
    return jsonResponse(result.body, result.status);
  }
}

const app = new Hono<{ Bindings: Env }>();

app.get('/health', (c) => c.json({ status: 'ok' }, 200));

app.get('/ai-probe', async (c) => {
  try {
    const model = c.req.query('model') || '@cf/meta/llama-4-scout-17b-16e-instruct';
    const result = await c.env.AI.run(model, {
      messages: [{ role: 'user', content: 'Return only the JSON object {"ok":true}' }],
      max_tokens: 80,
    });
    return c.json({ ok: true, result }, 200);
  } catch (error: any) {
    return c.json({ ok: false, error: String(error?.message || error) }, 500);
  }
});

app.post('/ai-compile-debug', async (c) => {
  const ruleset = await c.req.json();
  const compiled = await compileRulesetWithAI(ruleset, c.env.AI, c.env.AI_GATEWAY_API_KEY);
  return c.json({ compiled }, compiled ? 200 : 422);
});

app.post('/decide', async (c) => {
  let event: any;
  try {
    event = await c.req.json();
  } catch (_) {
    return c.json({ error: 'MALFORMED_JSON' }, 400);
  }
  if (!isObject(event)) return c.json({ error: 'MALFORMED_JSON' }, 400);
  if (event.session_id === undefined || event.session_id === null) {
    return c.json({ error: 'MISSING_FIELD' }, 400);
  }
  if (typeof event.session_id !== 'string') {
    return c.json({ error: 'INVALID_FIELD' }, 400);
  }

  const stub = c.env.NIGHT_SESSION.getByName(event.session_id);
  return stub.fetch('https://night-session/decide', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(event),
  });
});

app.notFound((c) => c.json({ error: 'NOT_FOUND' }, 404));

export default app;
