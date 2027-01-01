import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Config } from './config.ts';
import type { Choices } from './core/compare.ts';
import { LOADED_TYPES } from './core/content.ts';
import { safeEqual } from './crypto.ts';
import { recordExchange, refusal } from './evidence.ts';
import type { Recorder } from './evidence.ts';
import { HevyClient, HevyError } from './hevy/client.ts';
import { authorizeUrl, exchangeCode } from './hevy/oauth.ts';
import { forPage } from './hevy/said.ts';
import { Service, Stop, explain } from './service.ts';
import type { SwapInput } from './service.ts';
import { SESSION_MS } from './store.ts';
import type { OpStatus, Operation, Store } from './store.ts';
import { ReconnectNeeded, Tokens } from './tokens.ts';
import type { Html } from './web/html.ts';
import { failure, page, reconnect } from './web/layout.ts';
import type { Chrome } from './web/layout.ts';
import { picture } from './web/pictures.ts';
import { checked, linked, result, reviewCreate } from './web/routine.ts';
import type { Found } from './web/routine.ts';
import { KEEP, chooseRoutine, readSetup, setup, setupUrl } from './web/setup.ts';
import type { SetupForm } from './web/setup.ts';
import { toKg, typedWeight } from './web/units.ts';
import { about, connect, welcome } from './web/welcome.ts';

const BODY_LIMIT = 16 * 1024;
const RESULT_TITLES: Record<OpStatus, string> = {
  ready: 'Not applied yet', pending: 'Checking Hevy', uncertain: 'Checking Hevy', verified: 'Saved and checked', mismatch: 'Check this in Hevy',
  not_saved: 'Nothing was saved', stale: 'Nothing was saved',
};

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
  const weight = typedWeight(raw);
  if (Number.isNaN(weight)) throw new Stop('Enter the weight as a number, like 12 or 12.5.');
  return weight === null ? null : toKg(weight, unit === 'lb' ? 'lb' : 'kg');
}

export interface App {
  server: Server;
}

/** A file from `public/`. */
export interface PublicFile {
  type: string;
  cache: string;
  body: Buffer;
}

/** What differs between Node and Cloudflare. */
export interface Host {
  store: Store;
  record: Recorder;
  log: (line: string) => void;
  /** Style, script, pictures and font, by address. Cloudflare sends them itself, before Mort is asked. */
  files?: Map<string, PublicFile>;
}

/** Everything comes from this site, and nothing is written inside the page. */
const CONTENT_RULES = [
  "default-src 'none'", "style-src 'self'", "script-src 'self'", "img-src 'self'", "font-src 'self'",
  // This also covers where a form gets redirected, so signing in to Hevy must stay a link.
  "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
].join('; ');

/** What is known about the visitor so far, for the error pages. */
interface Seen {
  chrome: Chrome;
  gym: string | null;
}

export function createApp(cfg: Config, { store, record, log, files }: Host): App {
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

  const stranger: Chrome = {
    fixture: cfg.fixture, hosted: cfg.hosted, csrf: '', username: null, signedIn: false, linked: false, pic: () => picture(null),
  };

  async function handle(req: IncomingMessage, res: ServerResponse, seen: Seen): Promise<void> {
    if (req.headers.host !== base.host) throw new HttpStop(421, `Open Mort at ${cfg.baseUrl}`);
    const url = new URL(req.url ?? '/', cfg.baseUrl);
    const path = url.pathname;
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'POST') throw new HttpStop(405, 'Not supported.');

    const file = method === 'GET' ? files?.get(path) : undefined;
    if (file) {
      res.writeHead(200, { 'content-type': file.type, 'cache-control': file.cache });
      res.end(file.body);
      return;
    }

    const cookie = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${cookieName}=`));
    let sid = cookie?.slice(cookieName.length + 1) ?? '';
    const session = sid ? store.session(sid) : null;
    if (!session) sid = '';
    const ownerId = session?.ownerId ?? null;
    const connection = ownerId ? store.connection(ownerId) : null;
    const link = ownerId ? store.link(ownerId) : null;

    const chrome: Chrome = {
      fixture: cfg.fixture, hosted: cfg.hosted, csrf: sid ? store.csrf(sid) : '', username: connection?.username || null,
      signedIn: connection !== null, linked: link !== null,
      // Without the exercise list in memory, the picture's own request looks it up, so no page waits for it.
      pic(templateId) {
        const known = ownerId && service.knownTemplates(ownerId);
        return known ? picture(known.get(templateId)?.equipment) : `/pic/${encodeURIComponent(templateId)}`;
      },
    };
    seen.chrome = chrome;
    const send = (title: string, body: Html, status = 200, here = '') => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
      res.end(page(chrome, title, body, here));
    };
    const go = (to: string) => {
      res.writeHead(303, { location: to });
      res.end();
    };

    const at = `${method} ${path}`;
    const showWelcome = () => send('Keep your second gym routine up to date', welcome(chrome, Math.min(2, Math.max(0, Math.trunc(Number(url.searchParams.get('example')) || 0)))));
    if (at === 'GET /welcome') return showWelcome();
    if (at === 'GET /about') return send('About and privacy', about(chrome), 200, 'about');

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
        send('Connect', connect(chrome, 'This sign-in link was already used or has expired. Start again.'), 400);
        return;
      }
      if (url.searchParams.get('error') === 'access_denied') {
        record('oauth', { result: 'denied' });
        send('Connect', connect(chrome, 'You declined in Hevy, so Mort has no access. You can try again any time.'));
        return;
      }
      const withCode = (sentence: string, said: string) => (said ? `${sentence} Hevy’s error code: ${said}` : sentence);
      if (!code) {
        const said = forPage(url.searchParams.get('error') ?? '', []);
        record('oauth', { result: 'not_completed', ...(said ? { said } : {}) });
        send('Connect', connect(chrome, withCode('Hevy didn’t complete the sign-in. Start again.', said)), 400);
        return;
      }
      let grant;
      try {
        grant = await exchangeCode(cfg.oauth, code);
      } catch (e) {
        record('oauth', { result: 'exchange_failed', ...refusal(e) });
        send('Connect', connect(chrome, withCode('Hevy didn’t accept the sign-in. Start again. If it keeps happening, the app may be full or its credentials may be wrong.', e instanceof HevyError ? e.said : '')), 502);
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
      if (at === 'GET /') return showWelcome();
      if (at === 'GET /connect') return send('Connect', connect(chrome, null));
      if (method === 'POST') throw new HttpStop(401, 'You’re signed out. Go back and connect again.');
      if (/^\/(setup|link|op)(\/|$)/.test(path)) return go('/connect');
      throw new HttpStop(404, 'There’s nothing at this address.');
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

    const picFor = method === 'GET' ? /^\/pic\/([^/]+)$/.exec(path)?.[1] : undefined;
    if (picFor) {
      const list = await service.templates(ownerId).catch(() => null);
      const found = list?.find((t) => t.id === decodeURIComponent(picFor));
      // Kept by the browser for a day, so the next visit needs no lookup. Not when Hevy gave no answer.
      res.writeHead(302, { location: picture(found?.equipment), ...(list ? { 'cache-control': 'private, max-age=86400' } : {}) });
      res.end();
      return;
    }

    seen.gym = link?.gymName ?? null;
    if (connection.needsReconnect) throw new ReconnectNeeded(connection.refusal);

    const setupId = /^\/setup\/([^/]+)$/.exec(path)?.[1];
    const opMatch = /^\/op\/([\w-]+)(?:\/(apply|check|abandon))?$/.exec(path);

    if (at === 'GET /' || at === 'GET /connect') return go(store.openOperation(ownerId) ? `/op/${store.openOperation(ownerId)!.id}` : link ? '/link' : '/setup');

    if (at === 'GET /setup') {
      if (link) return go('/link');
      return send('Pick your main routine', chooseRoutine(chrome, await service.routines(ownerId)));
    }
    if (setupId) {
      const id = decodeURIComponent(setupId);
      const f = readSetup(method === 'POST' ? form : url.searchParams);
      let problem: string[] = [];
      if (method === 'POST') {
        const press = form.get('do');
        // The page is one form, so nothing typed is lost when an exercise is chosen or searched for.
        const back = (to: Partial<SetupForm>, place: string) => go(`${setupUrl(id, { ...f, ...to })}#${place}`);
        const here = f.swaps.get(f.row ?? 0);
        // Moving on with the button says this exercise stays the same. Jumping to another one doesn't.
        if (form.has('next') && here?.pick === '') here.pick = KEEP;
        if (form.has('go') || form.has('next')) return back({ row: Number(form.get('next') ?? form.get('go')), q: '' }, 'row');
        if (press === 'suggest') return back({ q: '' }, 'find');
        // Enter in the search box searches. Enter anywhere else goes on to the review.
        if (press === 'find' || (press === 'enter' && f.q !== form.get('was'))) return back({}, 'find');
        try {
          const swaps: SwapInput[] = [];
          const types = new Map((await service.templates(ownerId)).map((t) => [t.id, t.type]));
          for (const [index, s] of [...f.swaps].sort(([a], [b]) => a - b)) {
            if (!s.pick || s.pick === KEEP) continue;
            try {
              // A weight typed for an earlier pick is still in the form, but out of sight, when this one takes none.
              const loaded = LOADED_TYPES.includes(types.get(s.pick) ?? '');
              swaps.push({ index, templateId: s.pick, weightKg: loaded ? parseWeight(s.weight, s.unit) : null });
            } catch (e) {
              // The problem has to be on the page that shows it.
              f.row = index;
              throw e;
            }
          }
          return go(`/op/${await service.previewCreate(ownerId, id, form.get('gym') ?? '', swaps, f.seen)}`);
        } catch (e) {
          if (!(e instanceof Stop)) throw e;
          problem = e.lines;
        }
      } else if (link) return go('/link');
      const [routine, templates] = await Promise.all([service.routine(ownerId, id), service.templates(ownerId)]);
      return send(`Set up ${routine.title}`, setup(chrome, routine, f, templates, problem), problem.length ? 409 : 200);
    }

    if (at === 'GET /link') return link ? send(`Your ${link.gymName} routine`, linked(chrome, link, store.names(link)), 200, 'routine') : go('/setup');
    if (at === 'GET /link/check') return go('/link');
    if (at === 'POST /link/check') {
      const choices: Choices = {};
      for (const [k, v] of form) if (k.startsWith('choice:') && (v === 'main' || v === 'home')) choices[k.slice(7)] = v;
      return send('Changes', checked(chrome, await service.check(ownerId, choices)), 200, 'routine');
    }
    if (at === 'POST /link/unlink') {
      if (store.openOperation(ownerId)) throw new Stop('Your last change is still being checked. Finish that first.');
      store.unlink(ownerId);
      return go('/setup');
    }

    const showResult = (op: Operation, found?: Found) => {
      // A finished create has just made the link, so it's read again here.
      const now = store.link(ownerId);
      chrome.linked = now !== null;
      const changed = (url.searchParams.get('changed') ?? '').split(',');
      send(RESULT_TITLES[op.status], result(chrome, op, now, now ? store.names(now) : { main: null, home: null }, changed, found), 200, 'routine');
    };
    if (opMatch) {
      const id = opMatch[1]!;
      const action = opMatch[2];
      if (method === 'POST' && action === 'apply') {
        const changed = await service.apply(ownerId, id);
        return go(`/op/${id}${changed.length ? `?changed=${changed.join()}` : ''}`);
      }
      if (method === 'POST' && action === 'check') {
        const { op, candidates, unreadable } = await service.reconcile(ownerId, id, form.get('candidate') ?? undefined);
        return showResult(op, { candidates, unreadable });
      }
      if (method === 'POST' && action === 'abandon') {
        service.abandonCreate(ownerId, id);
        return go(`/op/${id}`);
      }
      if (method === 'GET' && !action) {
        const op = store.operation(ownerId, id);
        if (!op) throw new HttpStop(404, 'That change isn’t available.');
        if (op.status === 'ready' && op.change.kind === 'create') return send('Review', reviewCreate(chrome, op, op.change));
        return showResult(op);
      }
    }
    throw new HttpStop(404, 'There’s nothing at this address.');
  }

  const server = createServer((req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    // A search engine has to be able to read this, so there is no robots.txt that blocks it.
    res.setHeader('x-robots-tag', 'noindex, nofollow');
    // Not `no-referrer`: that makes browsers send `Origin: null` on our own forms.
    res.setHeader('referrer-policy', 'same-origin');
    res.setHeader('content-security-policy', CONTENT_RULES);
    if (secure) res.setHeader('strict-transport-security', 'max-age=31536000');

    const seen: Seen = { chrome: stranger, gym: null };
    handle(req, res, seen).catch((e: unknown) => {
      if (res.headersSent) return void res.end();
      const [status, title, lines] =
        e instanceof HttpStop ? [e.status, 'That didn’t work', [e.message]]
        : e instanceof Stop ? [409, 'Mort stopped here', e.lines]
        : e instanceof ReconnectNeeded ? [401, 'Connect Hevy again', []]
        : e instanceof HevyError ? [502, 'Hevy didn’t complete that', [explain(e)]]
        : [500, 'Something went wrong in Mort', ['Nothing more was sent to Hevy. Go back and try again.']];
      // Name only: messages and stacks can carry request data.
      if (status === 500) log(`error ${e instanceof Error ? e.name : 'unknown'}`);
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
      res.end(page(seen.chrome, title, e instanceof ReconnectNeeded ? reconnect(title, seen.gym, e.said) : failure(title, lines)));
    });
  });
  server.requestTimeout = 30_000;

  return { server };
}
