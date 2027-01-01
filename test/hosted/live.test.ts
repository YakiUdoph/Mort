// FIXTURE TESTS. What only matters on Cloudflare: restarts, crashes, settings and logs.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { Browser, fixtureConfig, onWrangler, secretsOf } from '../support/browser.ts';
import { pushDay, startFakeHevy, startOldHost } from '../support/fake-hevy.ts';
import { startWrangler } from '../support/wrangler.ts';
import type { Wrangler } from '../support/wrangler.ts';

const HOST = 'https://mort.yakiudoph.workers.dev';
let persistTo: string;
let dev: Wrangler | null = null;
beforeEach(() => { persistTo = mkdtempSync(join(tmpdir(), 'mort-state-')); });
afterEach(async () => {
  await dev?.kill();
  dev = null;
  rmSync(persistTo, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

test('a restart keeps the sign-in and the link, and a crash during a write is settled without sending it again', async () => {
  const hevy = await startFakeHevy();
  const oldHost = await startOldHost(hevy.url);
  try {
    const keys = fixtureConfig(0, '');
    const start = async (port?: number) => {
      dev = await startWrangler({ main: 'test/hosted/fixture-worker.ts', persistTo, secrets: secretsOf(keys), ...(port ? { port } : {}) });
      await onWrangler(dev, fixtureConfig(dev.port, hevy.url, oldHost.url), 'the-same-object');
      return dev;
    };
    const { port, url } = await start();
    const b = new Browser(url);
    const main = hevy.add('user-a', 'Push', pushDay());
    const addSet = () => hevy.edit(main, (r) => r.exercises[0]!.sets.push({ ...r.exercises[0]!.sets[0]! }));
    const check = async () => b.submit(await b.get('/link'), /^\/link\/check$/);
    await b.connect();
    const review = await b.submit(await b.get(`/setup/${main.id}?gym=Home&row=0&q=dumbbell`), /^\/setup\//, { template: 'DB-BENCH', weight: '12' });
    assert.match((await b.submit(review, /apply$/)).text, /Saved and checked/);
    const home = hevy.routines.find((r) => r.title === 'Push (Home)')!;
    hevy.calls.length = 0;

    await dev!.kill();
    await assert.rejects(fetch(url), 'it really stopped');
    // Only Mort's own database. Wrangler also keeps a local debug store, which holds full request addresses.
    const files = readdirSync(join(persistTo, 'v3', 'do'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    const stored = files.map((f) => readFileSync(join(f.parentPath, f.name), 'latin1')).join('\n');
    assert.match(stored, /CREATE TABLE IF NOT EXISTS connections|CREATE TABLE connections/, 'this is the database');
    for (const [what, value] of Object.entries({
      access: hevy.issued()[0]!, refresh: hevy.issued().at(-1)!, session: b.cookie.split('=')[1]!, user: 'user-a', title: 'Push', exercise: 'DB-BENCH', note: 'Pause on the chest', routine: main.id,
    })) {
      assert.ok(!stored.includes(value), `${what} is readable on disk`);
    }
    await start(port);
    assert.match((await b.get('/')).text, /Home routine/, 'same cookie, same link');
    addSet();
    const change = await check();
    assert.match(change.text, /3 → 4/);
    assert.match((await b.submit(change, /apply$/)).text, /Saved and checked/);
    assert.equal(home.exercises[0]!.sets.length, 4);
    assert.equal(hevy.writes().length, 1);

    addSet();
    const next = await check();
    const reached = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    hevy.duringWrite = () => {
      reached.resolve();
      return answer.promise;
    };
    b.tap(next, /apply$/);
    await reached.promise;
    await dev!.kill();
    answer.resolve();
    await start(port);
    const unsure = await b.get('/');
    assert.match(unsure.text, /Checking Hevy/);
    assert.match((await b.submit(unsure, /check$/)).text, /Saved and checked/);
    assert.equal(hevy.writes().length, 2, 'one for each change');
    assert.equal(home.exercises[0]!.sets.length, 5);
  } finally {
    await dev?.kill();
    await oldHost.close();
    await hevy.close();
  }
});

test('the Worker as it will be deployed: without its secrets it says so, by name only', async () => {
  dev = await startWrangler({ main: 'src/worker.ts', persistTo, secrets: {} });
  const res = await fetch(dev.url);
  assert.equal(res.status, 503, 'and the real .env was not used');
  assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(dev.output(), /not started: Missing settings: HEVY_CLIENT_ID, HEVY_CLIENT_SECRET, MORT_SESSION_SECRET, MORT_STORAGE_KEY\./);
});

test('the Worker as it will be deployed: its own address, the real Hevy sign-in page, a secure cookie, and no code in its log', async () => {
  dev = await startWrangler({
    main: 'src/worker.ts', persistTo, secrets: secretsOf(fixtureConfig(0, '')), vars: {}, args: ['--host', new URL(HOST).host],
  });
  const get = (path: string, cookie = '') => fetch(dev!.url + path, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  const home = await get('/');
  assert.equal(home.status, 200);
  assert.doesNotMatch(await home.text(), /SIMULATED|FIXTURE/i);
  assert.match(await (await get('/about')).text(), /Mort runs on Cloudflare/);
  for (const path of ['/mort.css', '/mort.js', '/archivo.woff2', '/img/main.webp']) {
    const file = await get(path);
    assert.equal(file.status, 200, path);
    assert.equal(file.headers.get('x-robots-tag'), 'noindex, nofollow', path);
  }
  assert.match(home.headers.get('strict-transport-security')!, /max-age/);

  const start = await get('/auth/hevy/start');
  const to = new URL(start.headers.get('location')!);
  assert.equal(to.origin + to.pathname, 'https://hevy.com/oauth/authorize');
  assert.equal(to.searchParams.get('redirect_uri'), `${HOST}/auth/hevy/callback`);
  const cookie = start.headers.get('set-cookie')!;
  assert.match(cookie, /^__Host-mort=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);

  // A wrong state, so nothing is sent to the real Hevy.
  const back = await get('/auth/hevy/callback?code=one-time-code&state=wrong-state', cookie.split(';')[0]);
  assert.equal(back.status, 400);
  await get('/');
  await new Promise((r) => setTimeout(r, 200));
  assert.match(dev.output(), /"event":"oauth","result":"bad_state"/);
  assert.doesNotMatch(dev.output(), /one-time-code|wrong-state/);
});

test('the deploy settings: one free object, this address, and no request address in Cloudflare\'s logs', () => {
  const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '')) as Record<string, unknown>;
  assert.equal(config.name, 'mort');
  assert.deepEqual(config.exports, { Mort: { type: 'durable-object', storage: 'sqlite' } });
  assert.deepEqual(config.vars, { MORT_BASE_URL: HOST, HEVY_REDIRECT_URI: `${HOST}/auth/hevy/callback` });
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.assets, { directory: './public' }, 'free to serve, and nothing else is published');
  assert.deepEqual(config.observability, {
    redact_query_string: true, logs: { enabled: true, invocation_logs: false }, traces: { enabled: false }, issues: { enabled: false },
  });
});
