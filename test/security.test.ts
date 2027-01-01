// FIXTURE TESTS. OAuth, sessions, isolation and storage against a SIMULATED Hevy.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { loadConfig } from '../src/config.ts';
import { open, seal } from '../src/crypto.ts';
import { shape } from '../src/evidence.ts';
import { exchangeCode, refreshTokens } from '../src/hevy/oauth.ts';
import { openStore } from '../src/node.ts';
import { Browser, startApp } from './support/browser.ts';
import { pushDay } from './support/fake-hevy.ts';

let t: Awaited<ReturnType<typeof startApp>>;
let b: Browser;
beforeEach(async () => {
  t = await startApp();
  b = new Browser(t.cfg.baseUrl);
});
afterEach(() => t.close());

test('declined consent is explained and stores nothing', async () => {
  const { page } = await b.connect('deny');
  assert.match(page.text, /You declined in Hevy/);
  assert.match((await b.get('/setup')).text, /Connect Hevy/);
});

test('a failed sign-in shows Hevy\'s error code and logs it, but never a code, token or secret', async () => {
  const start = async () => new URL((await b.request('/auth/hevy/start')).headers.get('location')!).searchParams.get('state')!;
  const log = async () => (await t.evidence()).entries.filter((e) => e.event === 'oauth').at(-1)!;

  const returned = await b.get(`/auth/hevy/callback?error=invalid_scope&state=${await start()}`);
  assert.match(returned.text, /Hevy&#39;s error code: invalid_scope/);
  let last = await log();
  assert.deepEqual([last.result, last.said], ['not_completed', 'invalid_scope']);

  const badCode = await b.get(`/auth/hevy/callback?code=not-a-real-code&state=${await start()}`);
  assert.match(badCode.text, /Hevy&#39;s error code: invalid_grant/);
  last = await log();
  assert.deepEqual([last.result, last.status, last.said], ['exchange_failed', 400, 'invalid_grant']);

  t.hevy.opts.clientSecret = 'changed-in-the-portal';
  assert.match((await b.connect()).page.text, /Hevy&#39;s error code: invalid_client/);
  last = await log();
  assert.deepEqual([last.status, last.said], [401, 'invalid_client']);

  t.hevy.refuseToken = (f) => ({ status: 500, body: { error: `boom ${f.get('code')} ${f.get('client_secret')} ${'x'.repeat(300)}` } });
  const { page, href } = await b.connect();
  assert.match(page.text, /Hevy&#39;s error code: boom \[removed\] \[removed\] x+…/);
  assert.equal(String((await log()).said).length, 200);
  const { raw } = await t.evidence();
  for (const secret of [new URL(href).searchParams.get('code')!, 'fixture-secret', 'not-a-real-code']) {
    assert.ok(!raw.includes(secret) && !page.text.includes(secret));
  }

  t.hevy.refuseToken = () => ({ status: 400, body: {} });
  assert.doesNotMatch((await b.connect()).page.text, /error code/, 'no code given, none claimed');
});

test('a redirected sign-in or renewal is a failure, and the client secret isn\'t sent on', async () => {
  let asked = 0;
  t.hevy.refuseToken = () => {
    asked++;
    return { status: 307, body: {} };
  };
  assert.match((await b.connect()).page.text, /Hevy didn&#39;t accept the sign-in/);
  assert.equal(asked, 1);
  const last = (await t.evidence()).entries.at(-1)!;
  assert.deepEqual([last.result, last.kind, last.status], ['exchange_failed', 'network', 307]);
  await assert.rejects(refreshTokens(t.cfg.oauth, 'x'), { kind: 'network', status: 307, outcomeUnknown: true });
  assert.equal(asked, 2);
});

test('search engines are told to keep out of every page, redirect and error', async () => {
  const at = async (path: string) => (await b.request(path)).headers.get('x-robots-tag');
  for (const path of ['/', '/style.css', '/auth/hevy/start', '/auth/hevy/callback', '/setup']) assert.equal(await at(path), 'noindex, nofollow', path);
  assert.match((await b.get('/')).text, /<meta name="robots" content="noindex,nofollow">/);
  await b.connect();
  for (const path of ['/setup', '/nope']) assert.equal(await at(path), 'noindex, nofollow', path);
});

test('the privacy text fits where Mort runs', async () => {
  const { text } = await b.get('/');
  if (t.cfg.hosted) {
    assert.match(text, /Mort runs on Cloudflare, which stores this for Mort/);
    assert.match(text, /Disconnecting deletes all of it from Mort at once\. Cloudflare can still restore deleted data for up to 30 days\. It stays encrypted\./);
    assert.match(text, /technical log on Cloudflare for 7 days/);
  } else {
    assert.match(text, /Nothing goes to anyone else\. Disconnecting deletes all of it\./);
    assert.doesNotMatch(text, /Cloudflare/);
  }
});

test('Connect works when Hevy redirects between its own hosts', async () => {
  const start = await b.request('/auth/hevy/start');
  const first = await fetch(start.headers.get('location')!, { redirect: 'manual' });
  assert.equal(first.status, 308);
  assert.notEqual(new URL(first.headers.get('location')!).host, new URL(start.headers.get('location')!).host);
  await b.connect();
  assert.match((await b.get('/')).text, /Choose your main routine/);
});

test('signing in is always a link, because form-action would block a form that ends up on another host', async () => {
  const signIn = /<a class="button" href="\/auth\/hevy\/start">/;
  const res = await b.request('/');
  assert.match(res.headers.get('content-security-policy')!, /form-action 'self'/);
  const connect = await res.text();
  t.hevy.add('user-a', 'Push', pushDay());
  await b.connect();
  t.hevy.revoke();
  const reconnect = (await b.get('/setup')).text;
  for (const page of [connect, reconnect]) {
    assert.match(page, signIn);
    assert.doesNotMatch(page, /<form/);
  }
});

test('OAuth state works once and only in the browser that started it', async () => {
  const { href } = await b.connect();
  assert.equal((await b.get(href)).status, 400, 'replayed callback');
  const start = await b.request('/auth/hevy/start');
  const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
  const other = new Browser(t.cfg.baseUrl);
  await other.request('/auth/hevy/start');
  assert.equal((await other.get(`/auth/hevy/callback?code=x&state=${state}`)).status, 400, 'state from another browser');
});

test('the session changes at sign-in and the cookie is protected', async () => {
  const start = await b.request('/auth/hevy/start');
  const before = b.cookie;
  assert.match(start.headers.get('set-cookie')!, /HttpOnly; SameSite=Lax/);
  await b.connect();
  assert.notEqual(b.cookie, before);
});

test('forms need this session\'s token, and other origins are refused', async () => {
  await b.connect();
  const post = (headers: Record<string, string>, csrf = 'wrong') =>
    b.request('/disconnect', { method: 'POST', body: new URLSearchParams({ csrf }), headers });
  assert.equal((await post({ origin: t.cfg.baseUrl })).status, 403);
  assert.equal((await post({ origin: 'https://evil.example' })).status, 403);
  assert.equal((await new Browser(t.cfg.baseUrl).post('/disconnect', { csrf: '' })).status, 401);
  assert.match((await b.get('/setup')).text, /Choose your main routine/, 'still connected');
});

test('one lifter cannot see or use another lifter\'s routine, preview or link', async () => {
  const mine = t.hevy.add('user-a', 'Push', pushDay());
  await b.connect();
  const review = await b.submit(await b.get(`/setup/${mine.id}?gym=Home&row=0&q=dumbbell`), /^\/setup\//, { template: 'DB-BENCH', weight: '12' });
  t.hevy.opts.user = 'user-b';
  const other = new Browser(t.cfg.baseUrl);
  await other.connect();
  assert.equal((await other.get(review.url)).status, 404);
  assert.match((await other.get(`/setup/${mine.id}`)).text, /can&#39;t find that routine/);
  const csrf = /name="csrf" value="([^"]+)"/;
  t.hevy.add('user-b', 'Legs', pushDay());
  const theirs = csrf.exec((await other.get(`/setup/${t.hevy.routines.at(-1)!.id}?q=dumbbell`)).text)![1]!;
  await other.post(`${review.url}/apply`, { csrf: theirs });
  assert.equal(t.hevy.writes().length, 0);
});

test('an expired token is renewed once even when several requests need it', async () => {
  const r = t.hevy.add('user-a', 'Push', pushDay());
  await b.connect();
  t.hevy.expireAccess();
  const pages = await Promise.all([b.get('/setup'), b.get(`/setup/${r.id}?q=dumbbell`), b.get('/setup')]);
  assert.ok(pages.every((p) => p.status === 200), pages.map((p) => p.status).join());
});

test('revoked access asks for a new connection, and reconnecting keeps the link', async () => {
  const r = t.hevy.add('user-a', 'Push', pushDay());
  await b.connect();
  const review = await b.submit(await b.get(`/setup/${r.id}?gym=Home&row=0&q=dumbbell`), /^\/setup\//, { template: 'DB-BENCH', weight: '12' });
  await b.submit(review, /apply$/);
  t.hevy.revoke();
  // The first answer comes from Hevy, later ones from what Mort stored. Both must say the same.
  for (const gone of [await b.submit(await b.get('/link'), /check$/), await b.get('/link')]) {
    assert.equal(gone.status, 401);
    assert.match(gone.text, /Connect Hevy again/);
    assert.match(gone.text, /Mort no longer has access to your Hevy account\./);
    assert.match(gone.text, /Your linked Home routine is kept\./);
    assert.match(gone.text, /<a class="button" href="\/auth\/hevy\/start">Connect Hevy<\/a>/);
    assert.doesNotMatch(gone.text, /Go back|invalid_grant/);
  }
  await b.connect();
  assert.match((await b.get('/')).text, /Home routine/);
});

test('a refused renewal is explained in plain words, and its code is only in the log', async () => {
  t.hevy.add('user-a', 'Push', pushDay());
  await b.connect();
  t.hevy.revoke();
  for (const visit of ['first', 'second']) {
    const page = await b.get('/setup');
    assert.equal(page.status, 401);
    assert.match(page.text, /Mort no longer has access/, visit);
    assert.doesNotMatch(page.text, /invalid_grant|Hevy said/, visit);
    assert.doesNotMatch(page.text, /is kept/, 'nothing is linked yet, so nothing is claimed');
  }
  const renewals = (await t.evidence()).entries.filter((e) => e.result === 'renewal_failed');
  assert.deepEqual(renewals.map((e) => [e.kind, e.status, e.said]), [['auth', 400, 'invalid_grant']]);
  await b.connect();
  assert.match((await b.get('/setup')).text, /Choose your main routine/);
});

test('a renewal refused for another reason still shows that reason until the lifter reconnects', async () => {
  t.hevy.add('user-a', 'Push', pushDay());
  await b.connect();
  for (const [error, shown] of [['App suspended', 'App suspended'], ['invalid_grant: App removed', 'App removed']] as const) {
    t.hevy.expireAccess();
    t.hevy.refuseToken = () => ({ status: 400, body: { error } });
    for (const visit of ['first', 'second']) assert.ok((await b.get('/setup')).text.includes(`Hevy said: “${shown}”`), `${error}, ${visit}`);
    assert.equal((await t.evidence()).entries.at(-1)!.said, error);
    t.hevy.refuseToken = null;
    await b.connect();
  }
});

test('access lost while applying: the code isn\'t shown, nothing is written, and the link survives', async () => {
  const r = t.hevy.add('user-a', 'Push', pushDay());
  await b.connect();
  const review = await b.submit(await b.get(`/setup/${r.id}?gym=Home&row=0&q=dumbbell`), /^\/setup\//, { template: 'DB-BENCH', weight: '12' });
  await b.submit(review, /apply$/);
  t.hevy.edit(r, (x) => { x.exercises[0]!.sets.push({ ...x.exercises[0]!.sets[0]! }); });
  const change = await b.submit(await b.get('/link'), /check$/);
  const before = t.hevy.writes().length;
  t.hevy.revoke();
  const lost = await b.submit(change, /apply$/);
  assert.match(lost.text, /Mort no longer has access[\s\S]*Your linked Home routine is kept/);
  assert.equal(t.hevy.writes().length, before);
  await b.connect();
  const result = await b.get(lost.url);
  assert.match(result.text, /Nothing was saved[\s\S]*Connect again/);
  for (const page of [lost, result]) assert.doesNotMatch(page.text, /invalid_grant/);
  assert.match((await b.submit(await b.get('/link'), /check$/)).text, /3 → 4/);
});

test('a renewal Hevy can\'t answer now: reason shown and logged without tokens, and the connection is kept', async () => {
  t.hevy.add('user-a', 'Push', pushDay());
  await b.connect();
  const before = t.hevy.issued();
  t.hevy.expireAccess();
  for (const [status, kind] of [[429, 'rate_limited'], [503, 'server']] as const) {
    t.hevy.refuseToken = (f) => ({ status, body: { error: `busy ${f.get('refresh_token')} ${f.get('client_secret')} ${'y'.repeat(300)}` } });
    const page = await b.get('/setup');
    const shown = /Hevy said: “([^”]*)”/.exec(page.text)![1]!;
    assert.match(shown, /^busy \[removed\] \[removed\] y+…$/);
    assert.equal(shown.length, 200);
    const last = (await t.evidence()).entries.filter((e) => e.result === 'renewal_failed').at(-1)!;
    assert.deepEqual([last.kind, last.status, last.said], [kind, status, shown]);
  }
  const { raw } = await t.evidence();
  for (const secret of [...before, 'fixture-secret']) assert.ok(!raw.includes(secret));
  t.hevy.refuseToken = null;
  assert.match((await b.get('/setup')).text, /Choose your main routine/, 'no new sign-in needed');
});

test('a short code or refresh token is removed too, though it doesn\'t look like one', async () => {
  t.hevy.refuseToken = (f) => ({ status: 400, body: { error: `bad ${f.get('code') ?? f.get('refresh_token')}` } });
  await assert.rejects(exchangeCode(t.cfg.oauth, 'abc'), { said: 'bad [removed]' });
  await assert.rejects(refreshTokens(t.cfg.oauth, 'xyz'), { said: 'bad [removed]' });
});

test('disconnect deletes the stored connection, link and session', async () => {
  const r = t.hevy.add('user-a', 'Push', pushDay());
  await b.connect();
  const review = await b.submit(await b.get(`/setup/${r.id}?gym=Home&row=0&q=dumbbell`), /^\/setup\//, { template: 'DB-BENCH', weight: '12' });
  await b.submit(review, /apply$/);
  const old = b.cookie;
  await b.submit(await b.get('/link'), /^\/disconnect$/);
  b.cookie = old;
  assert.match((await b.get('/link')).text, /Connect Hevy/);
  await b.connect();
  assert.match((await b.get('/')).text, /Choose your main routine/, 'link is gone after reconnecting');
});

test('routine names are escaped', async () => {
  t.hevy.add('user-a', '<img src=x onerror=alert(1)>', pushDay());
  await b.connect();
  assert.doesNotMatch((await b.get('/setup')).text, /<img/);
});

test('wrong host, unknown pages and oversized forms fail cleanly', async () => {
  await b.connect();
  const status = await new Promise((done) =>
    request({ host: 'localhost', port: t.cfg.port, path: '/', headers: { host: 'evil.example' } }, (r) => { r.resume(); done(r.statusCode); }).end());
  assert.equal(status, 421);
  assert.equal((await b.get('/nope')).status, 404);
  const big = await b.request('/link/check', { method: 'POST', body: new URLSearchParams({ x: 'a'.repeat(20_000) }), headers: { origin: t.cfg.baseUrl } });
  assert.equal(big.status, 413);
});

test('nothing readable is stored on disk, and data survives a restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mort-'));
  const file = join(dir, 'm.sqlite');
  const [k, secret] = [randomBytes(32), randomBytes(32)];
  const store = openStore(file, k, secret);
  const owner = store.saveConnection('hevy-user-1', 'someone', { accessToken: 'ACCESS-TOKEN', refreshToken: 'REFRESH-TOKEN', expiresAt: 1 });
  const sid = store.createSession(owner);
  store.close();
  const raw = readFileSync(file).toString('latin1');
  for (const secretText of ['ACCESS-TOKEN', 'REFRESH-TOKEN', 'someone', 'hevy-user-1', sid]) assert.ok(!raw.includes(secretText), secretText);
  const again = openStore(file, k, secret);
  assert.equal(again.connection(owner)?.tokens.refreshToken, 'REFRESH-TOKEN');
  assert.equal(again.session(sid)?.ownerId, owner);
  again.close();
  await rm(dir, { recursive: true });
});

test('the database lets one caller claim a preview, and holds one unresolved write per lifter', () => {
  const store = openStore(':memory:', randomBytes(32), randomBytes(32));
  const owner = store.saveConnection('u', 'n', { accessToken: 'a', refreshToken: 'r', expiresAt: 1 });
  const change = { kind: 'update' as const, linkId: 'l', sourceFingerprint: '', targetFingerprint: '', choices: {} };
  const first = store.preview(owner, change);
  assert.equal(store.claim(owner, first), true);
  assert.equal(store.claim(owner, first), false, 'same preview twice');
  assert.equal(store.claim(owner, store.preview(owner, change)), false, 'another preview while one is unresolved');
  store.close();
});

test('sealed values cannot be moved between rows or altered', () => {
  const key = randomBytes(32);
  const sealed = seal(key, 'link:a', { x: 1 });
  assert.deepEqual(open(key, 'link:a', sealed), { x: 1 });
  assert.throws(() => open(key, 'link:b', sealed));
  assert.throws(() => open(randomBytes(32), 'link:a', sealed));
});

test('evidence keeps field names and types, never values', () => {
  const s = JSON.stringify(shape({ routine: { title: 'Secret plan', sets: [{ kg: 80 }, { kg: 90 }, { kg: null }] } }));
  assert.equal(s, '{"routine":{"title":"string","sets":{"list":3,"of":[{"kg":"number"},{"kg":"null"}]}}}');
});

test('configuration refuses a mismatched callback, plain http in public, and short keys', () => {
  const key = randomBytes(32).toString('base64');
  const env = {
    HEVY_CLIENT_ID: 'a', HEVY_CLIENT_SECRET: 'b', HEVY_REDIRECT_URI: 'http://localhost:4310/auth/hevy/callback',
    MORT_BASE_URL: 'http://localhost:4310', MORT_SESSION_SECRET: key, MORT_STORAGE_KEY: key,
  };
  assert.equal(loadConfig(env).fixture, false);
  assert.throws(() => loadConfig({ ...env, HEVY_REDIRECT_URI: 'http://localhost:9999/auth/hevy/callback' }));
  assert.throws(() => loadConfig({ ...env, MORT_BASE_URL: 'http://mort.example', HEVY_REDIRECT_URI: 'http://mort.example/auth/hevy/callback' }));
  assert.throws(() => loadConfig({ ...env, MORT_STORAGE_KEY: 'c2hvcnQ=' }));
  assert.throws(() => loadConfig({ ...env, HEVY_CLIENT_SECRET: '' }), /HEVY_CLIENT_SECRET/);
});
