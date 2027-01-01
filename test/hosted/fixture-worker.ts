/** The real Worker with its Hevy addresses pointed at the SIMULATED Hevy. Never deployed. */
import type { ExecutionContext } from 'cloudflare:workers';
import type { Config } from '../../src/config.ts';
import worker, { Mort as Real } from '../../src/worker.ts';
import type { Env, Settings } from '../../src/worker.ts';

const now = { object: '', hevy: '', signIn: '' };

export class Mort extends Real {
  protected override config(env: Settings): Config {
    const cfg = super.config(env);
    return {
      ...cfg, fixture: true, apiBaseUrl: now.hevy,
      oauth: { ...cfg.oauth, authorizeUrl: `${now.signIn}/oauth/authorize`, tokenUrl: `${now.hevy}/api/token` },
    };
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    // Each test gets its own object, so its own empty database.
    if (url.pathname === '/fixture/use') {
      Object.assign(now, Object.fromEntries(url.searchParams));
      return new Response('ok');
    }
    if (url.pathname === '/fixture/mark') {
      console.log(url.searchParams.get('text'));
      return new Response('ok');
    }
    const { MORT } = env;
    const own = { idFromName: () => MORT.idFromName(now.object), get: (id: object) => MORT.get(id) };
    return worker.fetch(request, Object.assign({}, env, { MORT: own }), ctx);
  },
};
