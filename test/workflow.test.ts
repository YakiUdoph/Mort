// FIXTURE TESTS. The whole app over HTTP against a SIMULATED Hevy. Not evidence about the real service.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { Browser, startApp } from './support/browser.ts';
import type { Page } from './support/browser.ts';
import { exercise, pushDay, set } from './support/fake-hevy.ts';
import type { FakeRoutine } from './support/fake-hevy.ts';

let t: Awaited<ReturnType<typeof startApp>>;
let b: Browser;
let main: FakeRoutine;

beforeEach(async () => {
  t = await startApp();
  b = new Browser(t.cfg.baseUrl);
  main = t.hevy.add('user-a', 'Push', pushDay());
});
afterEach(() => t.close());

const preview = async (fields: Record<string, string> = {}): Promise<Page> => {
  const form = await b.get(`/setup/${main.id}?gym=Home&row=0&q=dumbbell`);
  return b.submit(form, /^\/setup\//, { template: 'DB-BENCH', weight: '12', unit: 'kg', ...fields });
};
const create = async (fields?: Record<string, string>) => b.submit(await preview(fields), /apply$/);
const linkUp = async () => {
  await b.connect();
  const done = await create();
  assert.match(done.text, /Saved and checked/);
  t.hevy.calls.length = 0;
  return t.hevy.routines.find((r) => r.title === 'Push (Home)')!;
};
const opUrl = (page: Page) => /action="(\/op\/[\w-]+)\/apply"/.exec(page.text)![1]!;
/** What the lifter reads, without markup. */
const plain = (text: string) => text.replace(/<[^>]+>/g, '');
/** Both exercises in the same row, main gym first. */
const rowOf = (...names: [main: string, home: string]) => {
  const [main, home] = names.map((n) => n.replace(/[()]/g, '\\$&'));
  return new RegExp(`<li[^>]*>(?:(?!</li>)[\\s\\S])*${main}(?:(?!</li>)[\\s\\S])*${home}`);
};
const check = async () => b.submit(await b.get('/link'), /^\/link\/check$/);
const REFRESH = /Refresh Hevy before you edit this routine there\.<\/strong> A page that was already open can overwrite this change\./;
const addSet = (r: FakeRoutine, n = 1) => t.hevy.edit(r, (x) => {
  for (let i = 0; i < n; i++) x.exercises[0]!.sets.push({ ...x.exercises[0]!.sets[0]! });
});

test('create: one new routine, swap and home load used, everything else copied, main untouched', async () => {
  await b.connect();
  const before = structuredClone(main);
  const review = await preview();
  assert.match(review.text, rowOf('Bench Press (Barbell)', 'Bench Press (Dumbbell)'));
  assert.match(review.text, /New routine, not created yet/);
  assert.match(review.text, /Your note on Bench Press \(Barbell\) stays in the main routine only/);
  assert.equal(t.hevy.writes().length, 0, 'previewing writes nothing');
  const done = await b.submit(review, /apply$/);
  assert.match(done.text, /Saved and checked/);
  assert.match(done.text, REFRESH);
  assert.equal(t.hevy.writes().length, 1);
  assert.deepEqual(main, before);
  const home = t.hevy.routines.find((r) => r.title === 'Push (Home)')!;
  assert.equal(home.exercises[0]!.exercise_template_id, 'DB-BENCH');
  assert.deepEqual(home.exercises[0]!.sets.map((s) => s.weight_kg), [12, 12, 12]);
  assert.deepEqual(home.exercises[1], main.exercises[1]);
});

test('main 3 to 4: same home routine, swap and load kept, then a second check writes nothing', async () => {
  const home = await linkUp();
  const untouched = structuredClone(home.exercises[1]);
  t.hevy.edit(home, (r) => { r.exercises[0]!.notes = ['Neutral grip']; });
  addSet(main);
  const review = await check();
  assert.match(review.text, /3 → 4/);
  assert.match(review.text, /12 kg/);
  assert.equal(t.hevy.writes().length, 0);
  const done = await b.submit(review, /apply$/);
  assert.match(done.text, /Saved and checked/);
  assert.match(done.text, REFRESH);
  assert.deepEqual(t.hevy.writes().map((w) => [w.method, w.path]), [['PUT', `/v1/routines/${home.id}`]]);
  assert.deepEqual(home.exercises[0]!.sets.map((s) => s.weight_kg), [12, 12, 12, 12]);
  assert.deepEqual(home.exercises[0]!.notes, ['Neutral grip']);
  assert.deepEqual(home.exercises[1], untouched);
  assert.match((await check()).text, /is up to date/);
  assert.equal(t.hevy.writes().length, 1);
});

test('an exercise with a rep range: swapped, updated and read back, with no empty set field sent on PUT', async () => {
  const range = () => set(80, null, { rep_range: { start: 8, end: 12 } });
  main.exercises[0]!.sets = [range(), range(), range()];
  const home = await linkUp();
  addSet(main);
  const review = await check();
  assert.match(review.text, /3 → 4/);
  assert.match((await b.submit(review, /apply$/)).text, /Saved and checked/);
  const put = t.hevy.writes()[0]!.body as { routine: { exercises: { sets: object[] }[] } };
  assert.deepEqual(put.routine.exercises[0]!.sets, Array(4).fill({ type: 'normal', weight_kg: 12, rep_range: { start: 8, end: 12 } }));
  assert.deepEqual(put.routine.exercises[1]!.sets[0], { type: 'warmup', weight_kg: 20, reps: 10 });
  assert.deepEqual(home.exercises[0]!.sets, Array(4).fill({ ...range(), weight_kg: 12 }));
  assert.match((await check()).text, /is up to date/);
});

test('the simulated Hevy answers like the real one: no rep_range without a range, and no null set field on PUT', async () => {
  await b.connect();
  const [token] = t.hevy.issued();
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(t.hevy.url + path, { method, headers: { authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: await res.json() as { error?: string; routine: { id: string; exercises: { sets: Record<string, unknown>[] }[] } } };
  };
  const sets = (await call('GET', `/v1/routines/${main.id}`)).json.routine.exercises[1]!.sets;
  assert.deepEqual(sets.map((s) => 'rep_range' in s), [false, true, false]);
  assert.deepEqual([sets[1]!.reps, sets[0]!.custom_metric], [null, null], 'every other empty field is there, as null');

  const body = (extra: object) => ({ routine: { title: 'X', exercises: [{ exercise_template_id: 'OHP', superset_id: null, rest_seconds: null, sets: [{ type: 'normal', ...extra }] }] } });
  assert.equal((await call('POST', '/v1/routines', { routine: { ...body({ reps: 5, rep_range: null }).routine } })).status, 201);
  for (const field of ['rep_range', 'reps', 'weight_kg', 'distance_meters', 'duration_seconds', 'custom_metric']) {
    const res = await call('PUT', `/v1/routines/${main.id}`, body({ [field]: null }));
    assert.equal(res.status, 400, field);
    assert.match(res.json.error!, /received null/);
  }
  assert.equal((await call('PUT', `/v1/routines/${main.id}`, body({ reps: 5 }))).status, 200);
});

test('a second change after the first: 3 to 4, then 4 to 5, on the same home routine', async () => {
  const home = await linkUp();
  for (const [from, to] of [[3, 4], [4, 5]] as const) {
    addSet(main);
    const review = await check();
    assert.match(review.text, new RegExp(`${from} → ${to}`));
    assert.match((await b.submit(review, /apply$/)).text, /Saved and checked/);
    assert.deepEqual(home.exercises[0]!.sets.map((s) => s.weight_kg), Array(to).fill(12));
    assert.match((await check()).text, /is up to date/);
  }
  assert.deepEqual(t.hevy.writes().map((w) => [w.method, w.path]), Array(2).fill(['PUT', `/v1/routines/${home.id}`]));
  assert.equal(t.hevy.routines.length, 2);
});

test('main edited while an update is being saved: this save stands, and the edit shows up next time', async () => {
  const home = await linkUp();
  addSet(main);
  const review = await check();
  t.hevy.duringWrite = () => addSet(main);
  assert.match((await b.submit(review, /apply$/)).text, /Saved and checked/);
  assert.equal(home.exercises[0]!.sets.length, 4, 'only the approved change was saved');
  const next = await check();
  assert.match(next.text, /4 → 5/);
  assert.equal(t.hevy.writes().length, 1, 'the new edit waits for approval');
  await b.submit(next, /apply$/);
  assert.equal(home.exercises[0]!.sets.length, 5);
});

test('main edited while an update is being saved and the reply is lost', async () => {
  const home = await linkUp();
  addSet(main);
  const review = await check();
  t.hevy.faults.push({ method: 'PUT', fault: 'drop-after' });
  t.hevy.duringWrite = () => addSet(main);
  const settled = await b.submit(await b.submit(review, /apply$/), /check$/);
  assert.match(settled.text, /Saved and checked/);
  assert.equal(home.exercises[0]!.sets.length, 4);
  assert.match((await check()).text, /4 → 5/);
  assert.equal(t.hevy.writes().length, 1);
});

test('main edited while the copy is being created: the edit shows up next time', async () => {
  await b.connect();
  const review = await preview();
  t.hevy.duringWrite = () => addSet(main);
  assert.match((await b.submit(review, /apply$/)).text, /Saved and checked/);
  assert.match((await check()).text, /3 → 4/);
  assert.equal(t.hevy.writes().length, 1);
});

test('stale preview: a change to either routine after the preview stops the write', async () => {
  const home = await linkUp();
  addSet(main);
  for (const r of [home, main]) {
    const review = await check();
    t.hevy.edit(r, (x) => { x.exercises[1]!.rest_seconds = (x.exercises[1]!.rest_seconds ?? 0) + 5; });
    const done = await b.submit(review, /apply$/);
    assert.match(done.text, /Nothing was saved/);
    assert.match(done.text, /changed after this preview/);
  }
  assert.equal(t.hevy.writes().length, 0);
});

test('double tap: two applies at once send one write', async () => {
  await linkUp();
  addSet(main);
  const review = await check();
  await Promise.all([b.submit(review, /apply$/), b.submit(review, /apply$/), b.submit(review, /apply$/)]);
  assert.equal(t.hevy.writes().length, 1);
});

test('the approved change becomes the new baseline, so a later home edit is local and not a conflict', async () => {
  const home = await linkUp();
  addSet(main);
  await b.submit(await check(), /apply$/);
  addSet(home);
  const kept = (await check()).text;
  assert.match(plain(kept), /You changed this one here only, so it stays at 5 sets\. Main has 4\./);
  assert.doesNotMatch(kept, /up to date/);
});

test('an open Hevy page puts the home routine back after a save: both counts shown, not called up to date, nothing written', async () => {
  const home = await linkUp();
  const old = structuredClone(home.exercises);
  addSet(main);
  await b.submit(await check(), /apply$/);
  t.hevy.edit(home, (r) => { r.exercises = old; });
  const kept = await check();
  assert.match(kept.text, /<b>Nothing to save, but the set counts differ<\/b>/);
  assert.match(plain(kept.text), /Bench Press \(Dumbbell\)[\s\S]*You changed this one here only, so it stays at 3 sets\. Main has 4\./);
  assert.doesNotMatch(kept.text, /up to date|Apply change/);
  assert.equal(t.hevy.writes().length, 1);
  addSet(home);
  assert.match((await check()).text, /is up to date/, 'the counts match again');
});

test('a home-only edit that ends at the same count as main is up to date', async () => {
  const home = await linkUp();
  addSet(home);
  addSet(main);
  addSet(main);
  await b.submit(await b.submit(await check(), /^\/link\/check$/, { 'choice:r0': 'home' }), /apply$/);
  addSet(home);
  const same = (await check()).text;
  assert.match(same, /is up to date/);
  assert.match(plain(same), /stays at 5 sets\. Main has 5\./);
});

/** Holds Hevy's answer to the next write until `release` is called. */
const holdWrite = () => {
  const reached = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  t.hevy.duringWrite = () => {
    reached.resolve();
    return answer.promise;
  };
  return { reached: reached.promise, release: answer.resolve };
};
const soon = async (ready: () => boolean | Promise<boolean>) => {
  for (const until = Date.now() + 5000; Date.now() < until;) {
    if (await ready()) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return false;
};

for (const moment of ['while Mort is still reading', 'during the write'] as const) {
  test(`the tab closes in the middle of Apply, ${moment}: the change is finished and checked, and sent once`, async () => {
    const home = await linkUp();
    addSet(main);
    const review = await check();
    const held = holdWrite();
    t.hevy.calls.length = 0;
    const closeTab = b.tap(review, /apply$/);
    if (moment === 'during the write') await held.reached;
    else await soon(() => t.hevy.calls.length > 0);
    closeTab();
    await new Promise((r) => setTimeout(r, 300));
    held.release();
    // Opening the page only shows what Mort stored. It doesn't ask Hevy, so the closed tab's request did the rest.
    assert.ok(await soon(async () => /Saved and checked/.test((await b.get(opUrl(review))).text)));
    assert.equal(t.hevy.writes().length, 1);
    assert.equal(home.exercises[0]!.sets.length, 4);
    assert.match((await check()).text, /is up to date/);
  });
}

test('double tap on create makes one copy', async () => {
  await b.connect();
  const review = await preview();
  await Promise.all([b.submit(review, /apply$/), b.submit(review, /apply$/)]);
  assert.equal(t.hevy.routines.filter((r) => r.title === 'Push (Home)').length, 1);
});

test('home-only edit is kept; both changed asks; each choice does what it says', async () => {
  const home = await linkUp();
  addSet(home, 2);
  assert.match((await check()).text, /You changed this one here only/);
  addSet(main);
  const ask = await check();
  assert.match(ask.text, /Before: main 3, here 3\. Now: main 4, here 5\./);
  assert.doesNotMatch(ask.text, /Apply change/);
  const keep = await b.submit(ask, /^\/link\/check$/, { 'choice:r0': 'home' });
  const confirmed = await b.submit(keep, /apply$/);
  assert.match(confirmed.text, /Nothing was changed in Hevy/);
  assert.doesNotMatch(confirmed.text, REFRESH, 'there is no change to overwrite');
  assert.equal(t.hevy.writes().length, 0);
  const later = (await check()).text;
  assert.match(later, /Nothing to save, but the set counts differ/);
  assert.match(plain(later), /You chose to keep this one at 5 sets\. Main has 4\./);
  assert.doesNotMatch(later, /up to date/);
  addSet(main, 2);
  const use = await check();
  assert.match(use.text, /5 → 6/);
});

test('lost PUT answer: settled by reading, never sent twice', async () => {
  const home = await linkUp();
  addSet(main);
  t.hevy.faults.push({ method: 'PUT', fault: 'drop-after' });
  const review = await check();
  const lost = await b.submit(review, /apply$/);
  assert.match(lost.text, /Checking Hevy/);
  assert.doesNotMatch(lost.text, /Saved and checked/);
  // Everything an impatient lifter might tap before the result is known.
  assert.match((await b.submit(review, /apply$/)).text, /Checking Hevy/);
  assert.match((await check()).text, /still being checked/);
  assert.match((await b.get('/')).text, /Checking Hevy/);
  assert.equal(t.hevy.writes().length, 1);
  const settled = await b.submit(lost, /check$/);
  assert.match(settled.text, /Saved and checked/);
  assert.equal(t.hevy.writes().length, 1);
  assert.equal(home.exercises[0]!.sets.length, 4);
});

test('a redirected write is never followed: its outcome is unknown, then settled by reading', async () => {
  const home = await linkUp();
  for (const status of [301, 302, 303, 307, 308]) {
    addSet(main);
    const before = t.hevy.writes().length;
    t.hevy.faults.push({ method: 'PUT', fault: { status, body: () => ({}) } });
    const lost = await b.submit(await check(), /apply$/);
    assert.match(lost.text, /Checking Hevy/, String(status));
    assert.doesNotMatch(lost.text, /Saved and checked|Nothing was saved/);
    assert.equal(t.hevy.writes().length, before + 1, 'not sent to the new address');
    assert.match((await b.submit(lost, /check$/)).text, /Nothing was saved/);
    assert.equal(home.exercises[0]!.sets.length, 3);
    assert.equal((await t.evidence()).entries.filter((e) => e.method === 'PUT').at(-1)!.status, status);
    t.hevy.edit(main, (r) => { r.exercises[0]!.sets.pop(); });
  }
});

test('a redirected create is never sent again, and a redirected read is a failure', async () => {
  await b.connect();
  t.hevy.faults.push({ method: 'POST', fault: { status: 307, body: () => ({}) } });
  assert.match((await create()).text, /Checking Hevy/);
  assert.equal(t.hevy.writes().length, 1);
  const other = new Browser(t.cfg.baseUrl);
  await other.connect();
  t.hevy.faults.push(...Array(2).fill({ method: 'GET', fault: { status: 302, body: () => ({}) } }));
  const page = await other.get(`/setup/${main.id}`);
  assert.equal(page.status, 502);
  assert.match(page.text, /Mort couldn’t reach Hevy/);
});

test('the success page names what was checked, and says the routine note wasn\'t', async () => {
  await b.connect();
  const created = plain((await create()).text);
  addSet(main);
  const updated = plain((await b.submit(await check(), /apply$/)).text);
  const rest = 'exercises and their order, supersets, sets, reps, weights, rest times and exercise notes.';
  assert.ok(created.includes(`these match what you approved: its name, ${rest}`), 'Hevy picks the folder of a new copy, so it isn\'t claimed');
  assert.ok(updated.includes(`these match what you approved: its name, folder, ${rest}`));
  for (const page of [created, updated]) {
    assert.match(page, /Mort can’t see a note on the whole routine, so it didn’t check that\./);
    assert.doesNotMatch(page, /everything matches/);
  }
});

test('PUT that never arrived is reported as not saved', async () => {
  const home = await linkUp();
  addSet(main);
  t.hevy.faults.push({ method: 'PUT', fault: 'drop-before' });
  const lost = await b.submit(await check(), /apply$/);
  const settled = await b.submit(lost, /check$/);
  assert.match(settled.text, /Nothing was saved/);
  assert.equal(home.exercises[0]!.sets.length, 3);
});

for (const fault of ['drop-after', 'empty-body', 'status:500'] as const) {
  test(`uncertain create (${fault}): never sent again, lifter confirms the copy`, async () => {
    await b.connect();
    t.hevy.faults.push({ method: 'POST', fault });
    const lost = await create();
    assert.match(lost.text, /Checking Hevy/);
    // A routine with the right name but other contents must not be offered.
    t.hevy.add('user-a', 'Push (Home)', [exercise('OHP', [set(1)])]);
    const look = await b.submit(lost, /check$/);
    assert.equal(t.hevy.writes().length, 1);
    if (fault === 'status:500') {
      assert.doesNotMatch(look.text, /This is the new copy/);
      assert.match((await b.submit(look, /abandon$/)).text, /Nothing was saved/);
      return;
    }
    assert.equal(look.text.match(/This is the new copy/g)?.length, 1);
    const done = await b.submit(look, /check$/);
    assert.match(done.text, /Saved and checked/);
    assert.equal(t.hevy.writes().length, 1);
  });
}

test('readback that differs is never called saved', async () => {
  await linkUp();
  addSet(main);
  const review = await check();
  t.hevy.opts.tamperNextWrite = true;
  const done = await b.submit(review, /apply$/);
  assert.match(done.text, /Check this in Hevy/);
  assert.match(done.text, /the weight is different/);
  assert.doesNotMatch(done.text, /Saved and checked/);
});

test('free account limit, 429 and 400 are told apart and save nothing', async () => {
  await b.connect();
  for (let i = 0; i < 3; i++) t.hevy.add('user-a', `Other ${i}`, pushDay());
  assert.match((await create()).text, /reached your routine limit/);
  t.hevy.opts.freeLimit = 99;
  t.hevy.faults.push({ method: 'POST', fault: 'status:429' });
  assert.match((await create()).text, /limiting requests/);
  t.hevy.faults.push({ method: 'POST', fault: 'status:400' });
  assert.match((await create()).text, /didn’t accept the routine/);
  assert.equal(t.hevy.routines.length, 4);
});

const refuse = (error: string | ((token: string) => string), status = 400) =>
  ({ status, body: (token: string) => ({ error: typeof error === 'string' ? error : error(token) }) });
const said = async (status = 400) => (await t.evidence()).entries.filter((e) => e.event === 'request' && e.status === status).map((e) => e.said);

test('a 400 on create or update: Hevy\'s own words are on the result page and in the evidence log', async () => {
  await b.connect();
  t.hevy.faults.push({ method: 'POST', fault: refuse('routine.exercises[0].rest_seconds must be an integer') });
  const created = await create();
  assert.match(created.text, /Nothing was saved/);
  assert.match(created.text, /Hevy said: “routine\.exercises\[0\]\.rest_seconds must be an integer”/);
  await create();
  addSet(main);
  t.hevy.faults.push({ method: 'PUT', fault: refuse('Too many sets') });
  const updated = await b.submit(await check(), /apply$/);
  assert.match(updated.text, /Nothing was saved/);
  assert.match(updated.text, /Hevy said: “Too many sets”/);
  assert.match((await b.get(updated.url)).text, /Too many sets/, 'still there after a refresh');
  assert.deepEqual(await said(), ['routine.exercises[0].rest_seconds must be an integer', 'Too many sets']);
});

for (const [status, outcome] of [
  [403, /Nothing was saved/], [404, /Nothing was saved/], [409, /Checking Hevy/], [422, /Nothing was saved/], [429, /Nothing was saved/], [500, /Checking Hevy/],
] as const) {
  test(`a ${status} on update: same outcome as before, with Hevy's words on the page and in the log`, async () => {
    await linkUp();
    addSet(main);
    t.hevy.faults.push({ method: 'PUT', fault: refuse(`Reason ${status}`, status) });
    const done = await b.submit(await check(), /apply$/);
    assert.match(done.text, outcome);
    assert.match(done.text, new RegExp(`Hevy said: “Reason ${status}”`));
    assert.deepEqual(await said(status), [`Reason ${status}`]);
    assert.equal(t.hevy.writes().length, 1);
  });
}

test('a 401: renewed once and saved, and if Hevy still refuses the page says why', async () => {
  const home = await linkUp();
  addSet(main);
  t.hevy.faults.push({ method: 'PUT', fault: refuse('Token expired', 401) });
  assert.match((await b.submit(await check(), /apply$/)).text, /Saved and checked/);
  assert.deepEqual(await said(401), ['Token expired']);
  addSet(main);
  const review = await check();
  t.hevy.faults.push(...['Token expired', 'App suspended'].map((m) => ({ method: 'PUT', fault: refuse(m, 401) })));
  const done = await b.submit(review, /apply$/);
  assert.match(done.text, /Nothing was saved/);
  assert.match(done.text, /Connect again\. Hevy said: “App suspended”/);
  assert.equal(home.exercises[0]!.sets.length, 4);
});

test('a missing routine keeps Mort\'s explanation and adds Hevy\'s; the routine limit says it once, and logs Hevy\'s', async () => {
  const home = await linkUp();
  t.hevy.routines.splice(t.hevy.routines.indexOf(home), 1);
  assert.match((await check()).text, /can’t find your Home routine[^<]*set up again\. Hevy said: “Routine not found”/);
  assert.deepEqual(await said(404), ['Routine not found']);
  await b.submit(await b.get('/link'), /unlink$/);
  t.hevy.opts.freeLimit = 1;
  const full = (await create()).text;
  assert.match(full, /Nothing was saved/);
  assert.match(full, /Hevy says you’ve reached your routine limit\. Free accounts can keep 4\. Delete one you don’t need in Hevy, then try again\./);
  assert.doesNotMatch(full, /Hevy said|routine-limit-exceeded/);
  assert.match(String((await said(403))[0]), /^routine-limit-exceeded/);
});

test('a refused read that names the routine: shown to the lifter, kept out of the log', async () => {
  await linkUp();
  const text = 'No access to Home, Bench Press (Dumbbell) at 12 kg or Pause on the chest';
  t.hevy.faults.push({ method: 'GET', fault: refuse(text, 403) });
  assert.match((await check()).text, /Hevy said: “No access to Home, Bench Press \(Dumbbell\) at 12 kg/);
  assert.equal((await said(403)).at(-1), '[removed] access to [removed]) at [removed] kg or [removed]');
  addSet(main);
  const review = await check();
  t.hevy.duringWrite = () => t.hevy.faults.push({ method: 'GET', fault: refuse('Push (Home) is locked, Bench Press (Dumbbell) too', 403) });
  assert.match((await b.submit(review, /apply$/)).text, /couldn’t read it back yet\. Hevy said: “Push \(Home\) is locked/);
  assert.equal((await said(403)).at(-1), '[removed]) is locked, [removed]) too');
});

test('a refused read while creating the copy is kept out of the log too', async () => {
  await b.connect();
  const review = await preview();
  t.hevy.faults.push({ method: 'GET', fault: refuse('Push has Bench Press (Barbell), denied', 403) });
  assert.match((await b.submit(review, /apply$/)).text, /Hevy said: “Push has Bench Press/);
  assert.equal((await said(403)).at(-1), '[removed] has [removed]), denied');
  const again = await preview();
  t.hevy.duringWrite = () => t.hevy.faults.push({ method: 'GET', fault: refuse('Push (Home) has Bench Press (Dumbbell), denied', 403) });
  assert.match((await b.submit(again, /apply$/)).text, /couldn’t read it back yet\. Hevy said: “Push \(Home\)/);
  assert.equal((await said(403)).at(-1), '[removed]) has [removed]), denied');
});

test('a 400 while reading back: the page says why, without claiming nothing was saved', async () => {
  const home = await linkUp();
  addSet(main);
  const review = await check();
  t.hevy.duringWrite = () => t.hevy.faults.push({ method: 'GET', fault: refuse('Invalid request') });
  const lost = await b.submit(review, /apply$/);
  assert.match(lost.text, /couldn’t read it back yet\. Hevy said: “Invalid request”/);
  assert.doesNotMatch(lost.text, /Nothing was saved/);
  assert.equal(home.exercises[0]!.sets.length, 4);
  assert.match((await b.submit(lost, /check$/)).text, /Saved and checked/);
});

test('a 400 that repeats a token, note, title or weight: none of it reaches the log', async () => {
  const home = await linkUp();
  t.hevy.edit(home, (r) => { r.exercises[0]!.notes = ['Neutral grip @home']; });
  addSet(main);
  t.hevy.faults.push({
    method: 'PUT',
    fault: refuse((token) => `Bearer ${token}: <b>Push (Home)</b> pinned_notes[0].content "Neutral grip @ho..." on Bench Press (Dumbbell) DB-BENCH at 12 kg is invalid`),
  });
  const done = await b.submit(await check(), /apply$/);
  assert.match(done.text, /Bearer \[removed\]: &lt;b&gt;Push \(Home\)&lt;\/b&gt;/, 'escaped, and the token is gone from the page too');
  assert.match(done.text, /Neutral grip/, 'the lifter can see their own note');
  const [line] = await said();
  assert.match(String(line), /pinned_notes\[0\]\.content/);
  assert.match(String(line), /kg is invalid$/);
  assert.doesNotMatch(String(line), /push|home|neutral|grip|bench|dumbbell|\b12\b/i);
  const { raw } = await t.evidence();
  for (const token of t.hevy.issued()) assert.ok(!raw.includes(token) && !done.text.includes(token));
  assert.doesNotMatch(raw, /Neutral|Bench Press|Pause on the chest/);
});

test('a long 400 is cut to 200 characters on the page and in the log', async () => {
  await b.connect();
  t.hevy.faults.push({ method: 'POST', fault: refuse('bad '.repeat(500)) });
  const shown = /Hevy said: “([^”]*)”/.exec((await create()).text)![1]!;
  assert.equal(shown.length, 200);
  assert.equal(String((await said())[0]).length, 200);
});

test('a routine that can\'t be read is listed as unavailable with the reason, and the others still work', async () => {
  t.hevy.opts.freeLimit = 99;
  t.hevy.add('user-a', 'Odd sets', [exercise('OHP', [set(40), set(40, 8, { type: 'mystery' })])]);
  t.hevy.add('user-a', 'No list', pushDay(), { raw: { exercises: null } });
  t.hevy.add('user-a', '', pushDay(), { raw: { title: 7 } });
  t.hevy.add('user-a', 'Legs', pushDay());
  await b.connect();
  const list = await b.get('/setup');
  assert.equal(list.status, 200);
  assert.equal(list.text.match(/<a class="rt pane" href="\/setup\//g)?.length, 2);
  assert.match(list.text, /Legs/);
  assert.match(list.text, /Unavailable: Odd sets<[\s\S]*exercise 1, set 2, type: unknown set type/);
  assert.match(list.text, /Unavailable: No list<[\s\S]*exercises: expected a list/);
  assert.match(list.text, /Unavailable: A routine whose name Mort can’t read<[\s\S]*title: expected text/);
  assert.match((await create()).text, /Saved and checked/, 'an unreadable routine doesn\'t block setup');
});

test('only unreadable routines: they are shown, and the account isn\'t called empty', async () => {
  main.raw = { exercises: null };
  await b.connect();
  const list = await b.get('/setup');
  assert.match(list.text, /Unavailable: Push</);
  assert.doesNotMatch(list.text, /You have no routines yet/);
});

test('uncertain create: a new routine Mort can\'t read is pointed out, an older one isn\'t', async () => {
  t.hevy.add('user-a', 'Old odd one', pushDay(), { raw: { exercises: null } });
  await b.connect();
  t.hevy.faults.push({ method: 'POST', fault: 'drop-after' });
  const lost = await create();
  const copy = t.hevy.routines.find((r) => r.title === 'Push (Home)')!;
  copy.raw = { exercises: null };
  const look = await b.submit(lost, /check$/);
  assert.match(look.text, /Push \(Home\)<\/b><br>This routine is new, but Mort can’t read it/);
  assert.doesNotMatch(look.text, /Old odd one|This is the new copy/);
  delete copy.raw;
  assert.match((await b.submit(await b.submit(look, /check$/), /check$/)).text, /Saved and checked/);
  assert.equal(t.hevy.writes().length, 1);
});

test('a field Mort does not know blocks the write by name', async () => {
  await linkUp();
  addSet(main);
  t.hevy.opts.extraRoutineField = true;
  const r = await check();
  assert.match(r.text, /changed nothing/);
  assert.match(r.text, /deload_week/);
  assert.equal(t.hevy.writes().length, 0);
});

test('deleted home routine asks for a new link', async () => {
  const home = await linkUp();
  t.hevy.routines.splice(t.hevy.routines.indexOf(home), 1);
  assert.match((await check()).text, /can’t find your Home routine/);
});

test('swaps that could not be tracked or copied safely are refused', async () => {
  await b.connect();
  assert.match((await preview({ template: 'OHP' })).text, /already in this routine/);
  main.exercises[1]!.sets.push(set(30, 12, { type: 'dropset' }));
  assert.match((await preview({ row: '1' })).text, /Overhead Press \(Barbell\): an exercise with drop sets or failure sets can’t be swapped yet/);
  main.exercises[1]!.sets = [set(20, 10, { type: 'warmup' })];
  assert.match((await preview({ row: '1' })).text, /there is no working set to copy/);
  assert.match((await preview({ template: 'nope' })).text, /isn’t in your Hevy exercise list/);
  assert.match((await preview({ weight: 'heavy' })).text, /Enter the weight as a number/);
  assert.equal(t.hevy.writes().length, 0);
});

test('pound loads are converted and shown in both units; an empty load stays empty', async () => {
  await b.connect();
  assert.match((await preview({ weight: '25', unit: 'lb' })).text, /11\.34 kg \(25 lb\)/);
  const done = await create({ weight: '' });
  assert.match(done.text, /Saved and checked/);
  assert.equal(t.hevy.routines.at(-1)!.exercises[0]!.sets[0]!.weight_kg, null);
});

test('long lists are read to the end', async () => {
  await b.connect();
  t.hevy.opts.freeLimit = 99;
  for (let i = 0; i < 23; i++) t.hevy.add('user-a', `Routine ${i}`, pushDay());
  assert.match((await b.get('/setup')).text, /Routine 22/);
  assert.match((await b.get(`/setup/${main.id}?gym=Home&row=0&q=zercher`)).text, /Zercher Squat/);
});

test('empty account explains what to do', async () => {
  t.hevy.routines.length = 0;
  await b.connect();
  assert.match((await b.get('/setup')).text, /You have no routines yet/);
});
