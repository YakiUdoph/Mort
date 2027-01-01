import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import type { Config } from '../../src/config.ts';
import { createNodeApp } from '../../src/node.ts';
import { startFakeHevy, startOldHost } from './fake-hevy.ts';
import type { Wrangler } from './wrangler.ts';

export async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, 'localhost', r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

export function fixtureConfig(port: number, hevyUrl: string, signInUrl = hevyUrl): Config {
  const baseUrl = `http://localhost:${port}`;
  return {
    baseUrl, port, dbPath: ':memory:', sessionSecret: randomBytes(32), storageKey: randomBytes(32), evidenceDir: null, apiBaseUrl: hevyUrl, fixture: true, hosted: false,
    oauth: {
      clientId: 'fixture-client', clientSecret: 'fixture-secret', redirectUri: `${baseUrl}/auth/hevy/callback`,
      authorizeUrl: `${signInUrl}/oauth/authorize`, tokenUrl: `${hevyUrl}/api/token`,
    },
  };
}

interface Running { evidence(): Promise<string>; stop(): Promise<void> }

async function onNode(cfg: Config): Promise<Running> {
  const evidenceDir = mkdtempSync(join(tmpdir(), 'mort-evidence-'));
  const app = createNodeApp({ ...cfg, evidenceDir }, () => {});
  try {
    await new Promise<void>((ok, no) => app.server.once('error', no).listen(cfg.port, 'localhost', ok));
  } catch (e) {
    app.store.close();
    rmSync(evidenceDir, { recursive: true });
    throw e;
  }
  return {
    evidence: async () => readdirSync(evidenceDir).map((f) => readFileSync(join(evidenceDir, f), 'utf8')).join(''),
    async stop() {
      await app.close();
      rmSync(evidenceDir, { recursive: true });
    },
  };
}

let wrangler: { dev: Wrangler; secrets: Config } | null = null;

/** Sends every later `startApp` in this process to one `wrangler dev`. */
export async function useWrangler() {
  const { startWrangler } = await import('./wrangler.ts');
  const persistTo = mkdtempSync(join(tmpdir(), 'mort-state-'));
  const secrets = fixtureConfig(0, '');
  const dev = await startWrangler({ main: 'test/hosted/fixture-worker.ts', persistTo, secrets: secretsOf(secrets) });
  wrangler = { dev, secrets };
  after(async () => {
    await dev.kill();
    rmSync(persistTo, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
}

export const secretsOf = (cfg: Config) => ({
  HEVY_CLIENT_ID: cfg.oauth.clientId, HEVY_CLIENT_SECRET: cfg.oauth.clientSecret,
  MORT_SESSION_SECRET: cfg.sessionSecret.toString('base64'), MORT_STORAGE_KEY: cfg.storageKey.toString('base64'),
});

/** Gives Mort under `wrangler dev` its own object and simulated Hevy, and reads what it logs. */
export async function onWrangler(dev: Wrangler, cfg: Config, object: string = randomUUID()): Promise<Running> {
  const fixture = (path: string, q: Record<string, string>) => fetch(`${dev.url}/fixture/${path}?${new URLSearchParams(q)}`);
  const from = dev.output().length;
  await fixture('use', { object, hevy: cfg.apiBaseUrl, signIn: new URL(cfg.oauth.authorizeUrl).origin });
  return {
    async evidence() {
      // Output arrives a little later than answers do, so wait for a line printed now.
      const text = `mark-${randomUUID()}`;
      await fixture('mark', { text });
      while (!dev.output().includes(text)) await new Promise((r) => setTimeout(r, 20));
      return dev.output().slice(from).split('\n').filter((l) => !l.startsWith('mark-')).join('\n');
    },
    async stop() {},
  };
}

export async function startApp(dbPath = ':memory:', pickPort = freePort) {
  const hevy = await startFakeHevy();
  // Every test signs in through a redirecting host, because the real Hevy has one.
  const oldHost = await startOldHost(hevy.url);
  const start = async (tries = 5): Promise<{ cfg: Config; app: Running }> => {
    const cfg = { ...fixtureConfig(wrangler?.dev.port ?? await pickPort(), hevy.url, oldHost.url), dbPath };
    if (wrangler) {
      Object.assign(cfg, { sessionSecret: wrangler.secrets.sessionSecret, storageKey: wrangler.secrets.storageKey, hosted: true });
      return { cfg, app: await onWrangler(wrangler.dev, cfg) };
    }
    try {
      return { cfg, app: await onNode(cfg) };
    } catch (e) {
      // Test files run side by side, so another one can take the free port first. Then try the next.
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || tries === 1) throw e;
      return start(tries - 1);
    }
  };
  const { cfg, app } = await start();
  return {
    hevy, cfg,
    /** What Mort logged: the file on Node, the console on Cloudflare. Raw and as entries. */
    async evidence() {
      const raw = await app.evidence();
      return { raw, entries: raw.split('\n').filter((l) => l.startsWith('{"at"')).map((l) => JSON.parse(l) as Record<string, unknown>) };
    },
    async close() {
      await app.stop();
      await oldHost.close();
      await hevy.close();
    },
  };
}

export interface Page { status: number; url: string; text: string }

const unescapeHtml = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Just enough browser for the tests: one cookie, redirects, and forms read from the page. */
export class Browser {
  base: string;
  cookie = '';
  constructor(base: string) {
    this.base = base;
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(new URL(path, this.base), {
      ...init, redirect: 'manual', headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...init.headers },
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    return res;
  }

  async #follow(res: Response, path: string): Promise<Page> {
    let [r, p] = [res, path];
    for (let i = 0; i < 5 && r.status === 303; i++) {
      p = r.headers.get('location')!;
      if (new URL(p, this.base).origin !== this.base) return { status: 303, url: p, text: '' };
      r = await this.request(p);
    }
    // A no-break space reads like any other.
    return { status: r.status, url: p, text: (await r.text()).replaceAll('\u00a0', ' ') };
  }

  async get(path: string) {
    return this.#follow(await this.request(path), path);
  }

  async post(path: string, fields: Record<string, string>) {
    const res = await this.request(path, { method: 'POST', body: new URLSearchParams(fields), headers: { origin: this.base } });
    return this.#follow(res, path);
  }

  /** The form whose action matches, with what a browser would send if nothing was touched. Buttons are left out. */
  #form(page: Page, action: RegExp) {
    for (const [, target, attrs, inner] of page.text.matchAll(/<form(?=[^>]*action="([^"]+)")([^>]*method="post"[^>]*)>([\s\S]*?)<\/form>/g)) {
      if (!action.test(target!)) continue;
      const id = /id="([^"]+)"/.exec(attrs!)?.[1];
      const own = [...inner!.matchAll(/<input[^>]*>/g), ...(id ? page.text.matchAll(new RegExp(`<input[^>]* form="${id}"[^>]*>`, 'g')) : [])];
      const fields: Record<string, string> = {};
      for (const [input] of own) {
        const get = (name: string) => unescapeHtml(new RegExp(` ${name}="([^"]*)"`).exec(input)?.[1] ?? '');
        if (/radio|checkbox/.test(get('type')) && !/ checked/.test(input)) continue;
        if (get('name')) fields[get('name')] = get('value');
      }
      return { target: target!, fields };
    }
    throw new Error(`No form for ${action} on ${page.url}:\n${page.text}`);
  }

  async submit(page: Page, action: RegExp, typed: Record<string, string> = {}) {
    const { target, fields } = this.#form(page, action);
    return this.post(target, { ...fields, ...typed });
  }

  /** Taps the button and returns a way to close the tab before the answer arrives. */
  tap(page: Page, action: RegExp): () => void {
    const { target, fields } = this.#form(page, action);
    const req = request(new URL(target, this.base), {
      method: 'POST', headers: { cookie: this.cookie, origin: this.base, 'content-type': 'application/x-www-form-urlencoded' },
    });
    req.on('error', () => {});
    req.end(new URLSearchParams(fields).toString());
    return () => void req.destroy();
  }

  async connect(pick: 'allow' | 'deny' = 'allow') {
    const start = await this.request('/auth/hevy/start');
    const consent = await (await fetch(start.headers.get('location')!)).text();
    const href = new RegExp(`id="${pick}" href="([^"]+)"`).exec(consent)![1]!.replaceAll('&amp;', '&');
    return { page: await this.get(href), href };
  }
}
