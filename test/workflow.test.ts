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
const check = async () => b.submit(await b.get('/link'), /^\/link\/check$/);
const addSet = (r: FakeRoutine, n = 1) => t.hevy.edit(r, (x) => {
  for (let i = 0; i < n; i++) x.exercises[0]!.sets.push({ ...x.exercises[0]!.sets[0]! });
});

test('create: one new routine, swap and home load used, everything else copied, main untouched', async () => {
  await b.connect();
  const before = structuredClone(main);
  const review = await preview();
  assert.match(review.text, /Bench Press \(Barbell\) → Bench Press \(Dumbbell\)/);
  assert.match(review.text, /Your note on Bench Press \(Barbell\) stays in the main routine only/);
  assert.equal(t.hevy.writes().length, 0, 'previewing writes nothing');
  const done = await b.submit(review, /apply$/);
  assert.match(done.text, /Saved and checked/);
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
  assert.deepEqual(t.hevy.writes().map((w) => [w.method, w.path]), [['PUT', `/v1/routines/${home.id}`]]);
  assert.deepEqual(home.exercises[0]!.sets.map((s) => s.weight_kg), [12, 12, 12, 12]);
  assert.deepEqual(home.exercises[0]!.notes, ['Neutral grip']);
  assert.deepEqual(home.exercises[1], untouched);
  assert.match((await check()).text, /is up to date/);
  assert.equal(t.hevy.writes().length, 1);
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
  assert.match((await check()).text, /You changed this one here only, so it stays at <span class="n">5</);
});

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
  assert.match((await b.submit(keep, /apply$/)).text, /Nothing was changed in Hevy/);
  assert.equal(t.hevy.writes().length, 0);
  assert.match((await check()).text, /is up to date/);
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
  assert.match((await create()).text, /didn&#39;t accept the routine/);
  assert.equal(t.hevy.routines.length, 4);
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
  assert.match((await check()).text, /can&#39;t find your Home routine/);
});

test('swaps that could not be tracked or copied safely are refused', async () => {
  await b.connect();
  assert.match((await preview({ template: 'OHP' })).text, /already in this routine/);
  assert.match((await preview({ row: '1' })).text, /only identical working sets/);
  assert.match((await preview({ template: 'PUSHUP' })).text, /doesn&#39;t take a weight/);
  assert.match((await preview({ template: 'nope' })).text, /isn&#39;t in your Hevy exercise list/);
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
