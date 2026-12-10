import { DurableObject } from 'cloudflare:workers';
import { compileRulesetWithAI } from './ai-compiler';
import { SessionCoordinator } from './engine';
import { isObject, jsonResponse } from './util';

export interface Env {
  NIGHT_SESSION: DurableObjectNamespace<NightSessionDO>;
  AI: any;
}

export class NightSessionDO extends DurableObject<Env> {
  coordinator: SessionCoordinator;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.coordinator = new SessionCoordinator(env.AI);
  }

  async fetch(request: Request): Promise<Response> {
    const event = await request.json();
    const result = await this.coordinator.handle(event);
    return jsonResponse(result.body, result.status);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResponse({ status: 'ok' }, 200);
    }

    if (request.method === 'GET' && url.pathname === '/ai-probe') {
      try {
        const model = url.searchParams.get('model') || '@cf/meta/llama-4-scout-17b-16e-instruct';
        const result = await env.AI.run(model, {
          messages: [{ role: 'user', content: 'Return only the JSON object {"ok":true}' }],
          max_tokens: 80,
        });
        return jsonResponse({ ok: true, result }, 200);
      } catch (error: any) {
        return jsonResponse({ ok: false, error: String(error?.message || error) }, 500);
      }
    }

    if (request.method === 'POST' && url.pathname === '/ai-compile-debug') {
      const ruleset = await request.json();
      const compiled = await compileRulesetWithAI(ruleset, env.AI);
      return jsonResponse({ compiled }, compiled ? 200 : 422);
    }

    if (request.method === 'POST' && url.pathname === '/decide') {
      let event: any;
      try {
        event = await request.json();
      } catch (_) {
        return jsonResponse({ error: 'MALFORMED_JSON' }, 400);
      }
      if (!isObject(event)) return jsonResponse({ error: 'MALFORMED_JSON' }, 400);
      if (event.session_id === undefined || event.session_id === null) {
        return jsonResponse({ error: 'MISSING_FIELD' }, 400);
      }
      if (typeof event.session_id !== 'string') {
        return jsonResponse({ error: 'INVALID_FIELD' }, 400);
      }

      const stub = env.NIGHT_SESSION.getByName(event.session_id);
      return stub.fetch('https://night-session/decide', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(event),
      });
    }

    return jsonResponse({ error: 'NOT_FOUND' }, 404);
  },
};
