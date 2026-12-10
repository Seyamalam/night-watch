import { DurableObject } from 'cloudflare:workers';
import { SessionCoordinator } from './engine';
import { isObject, jsonResponse } from './util';

export interface Env {
  NIGHT_SESSION: DurableObjectNamespace<NightSessionDO>;
}

export class NightSessionDO extends DurableObject<Env> {
  coordinator = new SessionCoordinator();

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
