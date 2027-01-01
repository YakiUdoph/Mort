import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../src/app.ts';
import type { Config } from '../../src/config.ts';
import { startFakeHevy, startOldHost } from './fake-hevy.ts';

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, 'localhost', r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

export function fixtureConfig(port: number, hevyUrl: string, signInUrl = hevyUrl): Config {
  const baseUrl = `http://localhost:${port}`;
  return {
    baseUrl, port, dbPath: ':memory:', sessionSecret: randomBytes(32), storageKey: randomBytes(32), evidenceDir: null, apiBaseUrl: hevyUrl, fixture: true,
    oauth: {
      clientId: 'fixture-client', clientSecret: 'fixture-secret', redirectUri: `${baseUrl}/auth/hevy/callback`,
      authorizeUrl: `${signInUrl}/oauth/authorize`, tokenUrl: `${hevyUrl}/api/token`,
    },
  };
}

export async function startApp(dbPath = ':memory:') {
  const hevy = await startFakeHevy();
  // Every test signs in through a redirecting host, because the real Hevy has one.
  const oldHost = await startOldHost(hevy.url);
  const port = await freePort();
  const evidenceDir = mkdtempSync(join(tmpdir(), 'mort-evidence-'));
  const cfg = { ...fixtureConfig(port, hevy.url, oldHost.url), evidenceDir, dbPath };
  const logs: string[] = [];
  const app = createApp(cfg, (l) => logs.push(l));
  await new Promise<void>((r) => app.server.listen(port, 'localhost', r));
  return {
    hevy, app, cfg, logs,
    /** The evidence log as written to disk, raw and as entries. */
    evidence() {
      const raw = readdirSync(evidenceDir).map((f) => readFileSync(join(evidenceDir, f), 'utf8')).join('');
      return { raw, entries: raw.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>) };
    },
    async close() {
      await app.close();
      await oldHost.close();
      await hevy.close();
      rmSync(evidenceDir, { recursive: true });
    },
  };
}

export interface Page { status: number; url: string; text: string }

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
    return { status: r.status, url: p, text: await r.text() };
  }

  async get(path: string) {
    return this.#follow(await this.request(path), path);
  }

  async post(path: string, fields: Record<string, string>) {
    const res = await this.request(path, { method: 'POST', body: new URLSearchParams(fields), headers: { origin: this.base } });
    return this.#follow(res, path);
  }

  /** Submits the form whose action matches, with its hidden fields, as the page would. */
  async submit(page: Page, action: RegExp, fields: Record<string, string> = {}) {
    for (const [, target, inner] of page.text.matchAll(/<form[^>]*method="post"[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)) {
      if (!action.test(target!)) continue;
      const hidden = Object.fromEntries([...inner!.matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
      return this.post(target!, { ...hidden, ...fields });
    }
    throw new Error(`No form for ${action} on ${page.url}:\n${page.text}`);
  }

  async connect(pick: 'allow' | 'deny' = 'allow') {
    const start = await this.request('/auth/hevy/start');
    const consent = await (await fetch(start.headers.get('location')!)).text();
    const href = new RegExp(`id="${pick}" href="([^"]+)"`).exec(consent)![1]!.replaceAll('&amp;', '&');
    return { page: await this.get(href), href };
  }
}
