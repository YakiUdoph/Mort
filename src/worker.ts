/** Mort on Cloudflare. The whole app runs inside one Durable Object, and the Worker only forwards to it. */
import { handleAsNodeRequest } from 'cloudflare:node';
import { DurableObject } from 'cloudflare:workers';
import type { DurableObjectState, ExecutionContext, Namespace } from 'cloudflare:workers';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import type { Config } from './config.ts';
import type { Db, Row } from './db.ts';
import { recorder } from './evidence.ts';
import { Store } from './store.ts';

export type Settings = Record<string, string | undefined>;
export type Env = Settings & { MORT: Namespace };

const objectDb = ({ storage }: DurableObjectState): Db => ({
  exec: (sql) => void storage.sql.exec(sql).toArray(),
  all: (sql, ...values) => storage.sql.exec(sql, ...values).toArray() as Row[],
  tx: (fn) => storage.transactionSync(fn),
  // Nothing to tidy: there is no separate log file here. Cloudflare keeps its own recovery copies.
  compact() {},
  close() {},
});

/** Ports here only name a server inside this isolate. A new number keeps a replaced object's server apart. */
let port = 8000;

export class Mort extends DurableObject {
  #port: number | null = null;

  constructor(ctx: DurableObjectState, env: Settings) {
    super(ctx, env);
    try {
      const cfg = this.config(env);
      const app = createApp(cfg, {
        store: new Store(objectDb(ctx), cfg.storageKey, cfg.sessionSecret),
        record: recorder(cfg.fixture, console.log),
        log: console.log,
      });
      port += 1;
      app.server.listen(port);
      this.#port = port;
    } catch (e) {
      // These messages name settings and never repeat a value.
      console.log(`not started: ${e instanceof Error ? e.message : 'unknown'}`);
    }
  }

  protected config(env: Settings): Config {
    return { ...loadConfig(env), hosted: true };
  }

  async fetch(request: Request): Promise<Response> {
    if (this.#port === null) {
      return new Response('Mort isn\'t set up yet.', { status: 503, headers: { 'x-robots-tag': 'noindex, nofollow' } });
    }
    const answer = handleAsNodeRequest(this.#port, request);
    // A lifter who closes the tab must not stop a change halfway.
    this.ctx.waitUntil(answer);
    return answer;
  }
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const answer = env.MORT.get(env.MORT.idFromName('mort')).fetch(request);
    ctx.waitUntil(answer);
    return answer;
  },
};
