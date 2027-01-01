import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Config } from './config.ts';
import type { Choices } from './core/compare.ts';
import { safeEqual } from './crypto.ts';
import { recordExchange, refusal } from './evidence.ts';
import type { Recorder } from './evidence.ts';
import { HevyClient, HevyError } from './hevy/client.ts';
import { authorizeUrl, exchangeCode } from './hevy/oauth.ts';
import { forPage } from './hevy/said.ts';
import { Service, Stop, explain } from './service.ts';
import { SESSION_MS } from './store.ts';
import type { Store } from './store.ts';
import { ReconnectNeeded, Tokens } from './tokens.ts';
import type { Html } from './web/html.ts';
import * as pages from './web/pages.ts';
import { toKg } from './web/units.ts';

const BODY_LIMIT = 16 * 1024;

class HttpStop extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  if (!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) {
    throw new HttpStop(415, 'Unsupported form type.');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new HttpStop(413, 'That form is too large.');
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function parseWeight(raw: string, unit: string): number | null {
  const text = raw.trim().replace(',', '.');
  if (text === '') return null;
  if (!/^\d{1,4}(\.\d{1,3})?$/.test(text)) throw new Stop('Enter the weight as a number, like 12 or 12.5.');
  return toKg(Number(text), unit === 'lb' ? 'lb' : 'kg');
}

export interface App {
  server: Server;
}

/** What differs between Node and Cloudflare. */
export interface Host {
  store: Store;
  record: Recorder;
  log: (line: string) => void;
}

export function createApp(cfg: Config, { store, record, log }: Host): App {
  const base = new URL(cfg.baseUrl);
  const secure = base.protocol === 'https:';
  const cookieName = secure ? '__Host-mort' : 'mort';
  const tokens = new Tokens(store, cfg.oauth, record);
  const onExchange = recordExchange(record);
  const service = new Service(
    store,
    (ownerId) => new HevyClient(tokens.for(ownerId), { baseUrl: cfg.apiBaseUrl, onExchange }),
    record,
  );

  const setCookie = (res: ServerResponse, value: string, maxAge: number) =>
    res.setHeader('set-cookie',
      `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);

  /** `seen` carries what the error pages need to know about the lifter. */
  async function handle(req: IncomingMessage, res: ServerResponse, seen: { gym: string | null }): Promise<void> {
    if (req.headers.host !== base.host) throw new HttpStop(421, `Open Mort at ${cfg.baseUrl}`);
    const url = new URL(req.url ?? '/', cfg.baseUrl);
    const path = url.pathname;
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'POST') throw new HttpStop(405, 'Not supported.');

    const cookie = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${cookieName}=`));
    let sid = cookie?.slice(cookieName.length + 1) ?? '';
    const session = sid ? store.session(sid) : null;
    if (!session) sid = '';
    const ownerId = session?.ownerId ?? null;
    const connection = ownerId ? store.connection(ownerId) : null;

    const chrome: pages.Chrome = {
      fixture: cfg.fixture, csrf: sid ? store.csrf(sid) : '', username: connection?.username || null,
    };
    const send = (title: string, body: Html, status = 200) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
      res.end(pages.page(chrome, title, body));
    };
    const go = (to: string) => {
      res.writeHead(303, { location: to });
      res.end();
    };

    if (path === '/style.css') {
      res.writeHead(200, { 'content-type': 'text/css; charset=utf-8' });
      res.end(pages.CSS);
      return;
    }

    if (method === 'GET' && path === '/auth/hevy/start') {
      if (!sid) {
        sid = store.createSession(null);
        setCookie(res, sid, 600);
      }
      go(authorizeUrl(cfg.oauth, store.createState(sid)));
      return;
    }

    if (method === 'GET' && path === '/auth/hevy/callback') {
      const state = url.searchParams.get('state') ?? '';
      const code = url.searchParams.get('code') ?? '';
      if (!sid || !store.useState(sid, state)) {
        record('oauth', { result: 'bad_state' });
        send('Connect', pages.connect(cfg.hosted, 'This sign-in link was already used or has expired. Start again.'), 400);
        return;
      }
      if (url.searchParams.get('error') === 'access_denied') {
        record('oauth', { result: 'denied' });
        send('Connect', pages.connect(cfg.hosted, 'You declined in Hevy, so Mort has no access. You can try again any time.'));
        return;
      }
      const withCode = (sentence: string, said: string) => (said ? `${sentence} Hevy's error code: ${said}` : sentence);
      if (!code) {
        const said = forPage(url.searchParams.get('error') ?? '', []);
        record('oauth', { result: 'not_completed', ...(said ? { said } : {}) });
        send('Connect', pages.connect(cfg.hosted, withCode('Hevy didn\'t complete the sign-in. Start again.', said)), 400);
        return;
      }
      let grant;
      try {
        grant = await exchangeCode(cfg.oauth, code);
      } catch (e) {
        record('oauth', { result: 'exchange_failed', ...refusal(e) });
        send('Connect', pages.connect(cfg.hosted, withCode('Hevy didn\'t accept the sign-in. Start again. If it keeps happening, the app may be full or its credentials may be wrong.', e instanceof HevyError ? e.said : '')), 502);
        return;
      }
      const owner = store.saveConnection(grant.userId, grant.username, grant);
      store.deleteSession(sid);
      setCookie(res, store.createSession(owner), SESSION_MS / 1000);
      record('oauth', { result: 'connected' });
      go('/');
      return;
    }

    if (!ownerId || !connection) {
      if (method === 'GET' && path === '/') send('Connect', pages.connect(cfg.hosted, null));
      else if (method === 'GET') go('/');
      else throw new HttpStop(401, 'You\'re signed out. Go back and connect again.');
      return;
    }

    let form = new URLSearchParams();
    if (method === 'POST') {
      const origin = req.headers.origin;
      if (origin !== undefined && origin !== base.origin) throw new HttpStop(403, 'That request came from another site.');
      form = await readForm(req);
      if (!safeEqual(form.get('csrf') ?? '', chrome.csrf)) throw new HttpStop(403, 'This page expired. Go back and refresh it.');
      if (path === '/disconnect') {
        service.disconnect(ownerId);
        setCookie(res, '', 0);
        go('/');
        return;
      }
    }
    const link = store.link(ownerId);
    seen.gym = link?.gymName ?? null;
    if (connection.needsReconnect) throw new ReconnectNeeded(connection.refusal);

    const at = `${method} ${path}`;
    const setupId = /^\/setup\/([^/]+)$/.exec(path)?.[1];
    const opMatch = /^\/op\/([\w-]+)(?:\/(apply|check|abandon))?$/.exec(path);

    if (at === 'GET /') return go(store.openOperation(ownerId) ? `/op/${store.openOperation(ownerId)!.id}` : link ? '/link' : '/setup');

    if (at === 'GET /setup') {
      if (link) return go('/link');
      return send('Set up', pages.chooseRoutine(await service.routines(ownerId)));
    }
    if (setupId) {
      const id = decodeURIComponent(setupId);
      if (method === 'POST') {
        const row = Number(form.get('row'));
        if (!Number.isInteger(row) || row < 0) throw new Stop('Pick an exercise to swap.');
        const op = await service.previewCreate(ownerId, id, form.get('gym') ?? '', [
          { index: row, templateId: form.get('template') ?? '', weightKg: parseWeight(form.get('weight') ?? '', form.get('unit') ?? 'kg') },
        ]);
        return go(`/op/${op}`);
      }
      const q = (url.searchParams.get('q') ?? '').slice(0, 80);
      const f = { gym: (url.searchParams.get('gym') ?? 'Home').slice(0, 40), row: Number(url.searchParams.get('row') ?? 0) || 0, q };
      const [routine, templates] = await Promise.all([
        service.routine(ownerId, id), q ? service.templates(ownerId) : Promise.resolve([]),
      ]);
      return send('Set up', pages.setup(chrome, routine, f, pages.findTemplates(templates, q)));
    }

    if (at === 'GET /link') return link ? send('Your link', pages.linked(chrome, link)) : go('/setup');
    if (at === 'POST /link/check') {
      const choices: Choices = {};
      for (const [k, v] of form) if (k.startsWith('choice:') && (v === 'main' || v === 'home')) choices[k.slice(7)] = v;
      return send('Changes', pages.checked(chrome, await service.check(ownerId, choices)));
    }
    if (at === 'POST /link/unlink') {
      if (store.openOperation(ownerId)) throw new Stop('Your last change is still being checked. Finish that first.');
      store.unlink(ownerId);
      return go('/setup');
    }

    if (opMatch) {
      const id = opMatch[1]!;
      const action = opMatch[2];
      if (method === 'POST' && action === 'apply') {
        await service.apply(ownerId, id);
        return go(`/op/${id}`);
      }
      if (method === 'POST' && action === 'check') {
        const { op, candidates, unreadable } = await service.reconcile(ownerId, id, form.get('candidate') ?? undefined);
        return send('Result', pages.result(chrome, op, store.link(ownerId), candidates, unreadable));
      }
      if (method === 'POST' && action === 'abandon') {
        service.abandonCreate(ownerId, id);
        return go(`/op/${id}`);
      }
      if (method === 'GET' && !action) {
        const op = store.operation(ownerId, id);
        if (!op) throw new HttpStop(404, 'That change isn\'t available.');
        if (op.status === 'ready' && op.change.kind === 'create') return send('Review', pages.reviewCreate(chrome, op, op.change));
        return send('Result', pages.result(chrome, op, link, []));
      }
    }
    throw new HttpStop(404, 'There\'s nothing at this address.');
  }

  const server = createServer((req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    // A search engine has to be able to read this, so there is no robots.txt that blocks it.
    res.setHeader('x-robots-tag', 'noindex, nofollow');
    // Not `no-referrer`: that makes browsers send `Origin: null` on our own forms.
    res.setHeader('referrer-policy', 'same-origin');
    // form-action also covers where a form gets redirected, so signing in to Hevy must stay a link.
    res.setHeader('content-security-policy',
      "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    if (secure) res.setHeader('strict-transport-security', 'max-age=31536000');

    const seen = { gym: null };
    handle(req, res, seen).catch((e: unknown) => {
      if (res.headersSent) return void res.end();
      const plain: pages.Chrome = { fixture: cfg.fixture, csrf: '', username: null };
      const [status, title, lines] =
        e instanceof HttpStop ? [e.status, 'That didn\'t work', [e.message]]
        : e instanceof Stop ? [409, 'Mort stopped here', e.lines]
        : e instanceof ReconnectNeeded ? [401, 'Connect Hevy again', []]
        : e instanceof HevyError ? [502, 'Hevy didn\'t complete that', [explain(e)]]
        : [500, 'Something went wrong in Mort', ['Nothing more was sent to Hevy. Go back and try again.']];
      // Name only: messages and stacks can carry request data.
      if (status === 500) log(`error ${e instanceof Error ? e.name : 'unknown'}`);
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
      res.end(pages.page(plain, title, e instanceof ReconnectNeeded ? pages.reconnect(title, seen.gym, e.said) : pages.failure(title, lines)));
    });
  });
  server.requestTimeout = 30_000;

  return { server };
}
