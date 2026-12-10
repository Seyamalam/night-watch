import { DurableObject } from 'cloudflare:workers';
import { Hono } from 'hono';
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
      ended: state.ended,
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
  state.ended = snapshot.state.ended || false;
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
