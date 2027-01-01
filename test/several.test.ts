// FIXTURE TESTS. Several swaps, warm-ups, uneven sets, supersets and rep ranges in one routine, against a SIMULATED Hevy.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { Browser, startApp } from './support/browser.ts';
import type { Page } from './support/browser.ts';
import { exercise, realDay, set } from './support/fake-hevy.ts';
import type { FakeRoutine } from './support/fake-hevy.ts';

let t: Awaited<ReturnType<typeof startApp>>;
let b: Browser;
let main: FakeRoutine;

beforeEach(async () => {
  t = await startApp();
  b = new Browser(t.cfg.baseUrl);
  main = t.hevy.add('user-a', 'Upper A', realDay());
  await b.connect();
});
afterEach(() => t.close());

const open = (query = '') => b.get(`/setup/${main.id}${query}`);
const press = (page: Page, typed: Record<string, string>) => b.submit(page, /^\/setup\//, typed);
const plain = (text: string) => text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const picked = (page: Page) => /name="template" value="([^"]*)" checked/.exec(page.text)?.[1];
const weight = (page: Page) => /name="weight"[^>]* value="([^"]*)"/.exec(page.text)?.[1];
const unit = (page: Page) => /name="unit" value="([^"]*)" checked/.exec(page.text)?.[1];
/** What each exercise says about itself above the choices. */
const states = (page: Page) => [...page.text.matchAll(/class="chip( done)?"[\s\S]*?<small>([^<]*)<\/small>/g)].map(([, done, s]) => `${done ? '✓ ' : ''}${s}`);
const dock = (page: Page) => plain(/<div class="dock"[\s\S]*?<\/div><\/div>/.exec(page.text)?.[0] ?? '');
const home = () => t.hevy.routines.find((r) => r.title === 'Upper A (Home)')!;
const check = async () => b.submit(await b.get('/link'), /^\/link\/check$/);
const shape = (r: FakeRoutine, row: number) => r.exercises[row]!.sets.map((s) => [s.type, s.weight_kg, s.reps ?? s.rep_range]);

/** Four of the six swapped, the way a lifter goes through them: pick, weight, next. */
async function fourSwaps() {
  let page = await open();
  page = await press(page, { next: '1', template: 'DB-BENCH', weight: '30' });
  page = await press(page, { do: 'find', q: 'landmine' });
  page = await press(page, { next: '2', template: 'LONG', weight: '35', unit: 'lb' });
  page = await press(page, { next: '3' });
  page = await press(page, { next: '4', template: 'GOBLET', weight: '24', unit: 'kg' });
  return press(page, { next: '5', template: 'BAND-CURL' });
}
const linkUp = async () => {
  const done = await b.submit(await press(await fourSwaps(), { do: 'review' }), /apply$/);
  assert.match(done.text, /routine created/);
  t.hevy.calls.length = 0;
  return home();
};

test('six exercises, four swapped: one new routine with its own weights, reps set by set, and no warm-ups on the swapped ones', async () => {
  const before = structuredClone(main);
  const last = await fourSwaps();
  assert.deepEqual(states(last), [
    '✓ Bench Press (Dumbbell), 30 kg', '✓ Single Arm Half Kneeling Landmine Press with Slow Eccentric and Pause at the Top, 35 lb', '✓ Stays the same',
    '✓ Goblet Squat (Kettlebell), 24 kg', '✓ Bicep Curl (Band), no weight', 'Choosing now',
  ]);
  assert.match(last.text, /5 of 6 exercises done/);
  const review = await press(last, { do: 'review' });
  assert.match(plain(review.text), /Your note and 2 warm-up sets on Bench Press \(Barbell\) stay in the main routine only\./);
  assert.match(plain(review.text), /Your warm-up set on Overhead Press \(Barbell\) stays in the main routine only\./);
  assert.match(plain(review.text), /Your warm-up set on Squat \(Barbell\) stays in the main routine only\./);
  assert.doesNotMatch(plain(review.text), /on Dumbbell Row stay/);
  assert.match(plain(review.text), /80 \/ 80 \/ 82\.5 kg \(176\.4 \/ 176\.4 \/ 181\.9 lb\), 8 \/ 8 \/ 6 reps Plus 2 warm-up sets/);
  assert.match(plain(review.text), /Home: Bench Press \(Dumbbell\) 30 kg \(66\.1 lb\), 8 \/ 8 \/ 6 reps/);
  assert.equal(t.hevy.writes().length, 0);

  const done = await b.submit(review, /apply$/);
  assert.match(done.text, /Home routine created/);
  assert.equal(t.hevy.writes().length, 1);
  assert.deepEqual(main, before, 'main is never written');
  const made = home();
  assert.deepEqual(made.exercises.map((e) => e.exercise_template_id), ['DB-BENCH', 'LONG', 'DB-ROW', 'GOBLET', 'BAND-CURL', 'ABWHEEL']);
  assert.deepEqual(shape(made, 0), [['normal', 30, 8], ['normal', 30, 8], ['normal', 30, 6]]);
  assert.deepEqual(shape(made, 1), Array(3).fill(['normal', 15.876, { start: 6, end: 10 }]));
  assert.deepEqual(shape(made, 3), [['normal', 24, 5], ['normal', 24, 5], ['normal', 24, 3]]);
  assert.deepEqual(shape(made, 4), Array(3).fill(['normal', null, { start: 8, end: 12 }]));
  assert.deepEqual([made.exercises[2], made.exercises[5]], [main.exercises[2], main.exercises[5]], 'the others are copied whole, warm-ups and weights included');
  assert.deepEqual(made.exercises.map((e) => [e.superset_id, e.rest_seconds]), main.exercises.map((e) => [e.superset_id, e.rest_seconds]));
  assert.match(dock(await check()), /is up to date/);
  assert.equal(t.hevy.writes().length, 1);
});

test('nothing is lost when moving between exercises, in any order, through searches and back from the review', async () => {
  let page = await press(await open(), { go: '3', gym: 'Garage', template: 'DB-BENCH', weight: '27,5', unit: 'lb' });
  page = await press(page, { go: '4', template: 'GOBLET-DB', weight: '24' });
  page = await press(page, { do: 'find', q: 'curl', weight: '7' });
  page = await press(page, { go: '0', template: 'BAND-CURL' });
  assert.deepEqual([picked(page), weight(page), unit(page)], ['DB-BENCH', '27,5', 'lb']);
  page = await press(page, { do: 'find', q: 'zzz' });
  assert.deepEqual([picked(page), weight(page)], ['DB-BENCH', '27,5'], 'a search for something else keeps the pick on the page');
  page = await press(page, { go: '3', q: '' });
  assert.deepEqual([picked(page), weight(page)], ['GOBLET-DB', '24']);
  page = await press(page, { go: '4' });
  assert.deepEqual([picked(page), weight(page)], ['BAND-CURL', '7']);
  assert.match(page.text, /What do you do at Garage instead\?/);
  // The address alone holds every answer, so reloading and the browser's Back button work too.
  assert.deepEqual(states(await b.get(page.url.split('#')[0]!)), states(page));

  const review = await press(page, { do: 'review' });
  const back = await b.get(/class="btn quiet" href="([^"]+)">Go back/.exec(review.text)![1]!.replaceAll('&amp;', '&'));
  assert.deepEqual(states(back), ['✓ Bench Press (Dumbbell), 12.474 kg', '✓ Stays the same', '✓ Stays the same', '✓ Goblet Squat (Dumbbell), 10.886 kg', '✓ Bicep Curl (Band), 3.175 kg', '✓ Stays the same']);
  assert.match((await press(back, { do: 'review' })).text, /Create Upper A \(Garage\)\?/);
  assert.equal(t.hevy.writes().length, 0);
});

test('an exercise counts as done once it is answered, and a swap can be taken back without losing its weight', async () => {
  let page = await open();
  assert.match(page.text, /0 of 6 exercises done/);
  page = await press(page, { go: '2' });
  assert.match(page.text, /0 of 6 exercises done/, 'looking at another one is not an answer');
  page = await press(page, { go: '0' });
  page = await press(page, { next: '1' });
  assert.equal(states(page)[0], '✓ Stays the same');
  page = await press(page, { go: '0', template: 'LONG', weight: '20' });
  page = await press(page, { go: '1', template: 'DB-BENCH', weight: '30' });
  page = await press(page, { go: '0' });
  page = await press(page, { go: '1', template: 'keep' });
  assert.equal(states(page)[0], '✓ Stays the same');
  const review = await press(page, { do: 'review' });
  assert.match(plain(review.text), /Home: Bench Press \(Barbell\)/);
  assert.match(plain(review.text), /Home: Single Arm/);
  page = await press(page, { go: '0' });
  assert.deepEqual([picked(page), weight(page)], ['keep', '30']);
});

test('the same replacement is never used twice: not offered, not pickable, and refused if it arrives anyway', async () => {
  main = t.hevy.add('user-a', 'Chest', [exercise('BB-BENCH', [set(80)]), exercise('INCLINE-BB', [set(60)])]);
  const second = await press(await open(), { next: '1', template: 'DB-BENCH', weight: '30' });
  assert.doesNotMatch(second.text, /name="template" value="DB-BENCH"/, 'not suggested again');
  const found = await press(second, { do: 'find', q: 'bench press' });
  assert.match(found.text, /value="DB-BENCH" disabled>[\s\S]{0,120}Used for Bench Press \(Barbell\)/);
  assert.match(found.text, /value="BB-BENCH" disabled>[\s\S]{0,120}Already in this routine/);
  const twice = await press(found, { do: 'review', template: 'DB-BENCH', weight: '20' });
  assert.equal(twice.status, 409);
  assert.match(twice.text, /Bench Press \(Dumbbell\) is picked for two exercises\. Pick a different one for each\./);
  assert.match((await press(twice, { do: 'review', template: 'INCLINE-DB' })).text, /Create Chest \(Home\)\?/, 'and it can be put right from there');
  assert.equal(t.hevy.writes().length, 0);
});

test('a weight that isn\'t a number brings up the exercise it belongs to, with the rest kept', async () => {
  let page = await press(await open(), { next: '1', template: 'DB-BENCH', weight: 'heavy' });
  assert.match(states(page)[0]!, /^Bench Press \(Dumbbell\), check the weight$/, 'not done yet');
  page = await press(page, { go: '3', template: 'LONG', weight: '20' });
  const stopped = await press(page, { do: 'review', template: 'GOBLET', weight: '24' });
  assert.equal(stopped.status, 409);
  assert.match(stopped.text, /Enter the weight as a number/);
  assert.deepEqual([picked(stopped), weight(stopped)], ['DB-BENCH', 'heavy']);
  const review = await press(stopped, { do: 'review', weight: '30' });
  assert.match(plain(review.text), /Home: Bench Press \(Dumbbell\) 30 kg[\s\S]*Home: Single Arm[\s\S]* 20 kg[\s\S]*Home: Goblet Squat \(Kettlebell\) 24 kg/);
});

test('main changes in Hevy during setup: a swap never lands on another exercise, and one that no longer works is named', async () => {
  const page = await press(await open(), { next: '1', template: 'DB-BENCH', weight: '30' });
  t.hevy.edit(main, (r) => { r.exercises[0]!.sets.push(set(40, 12, { type: 'dropset' })); });
  const dropped = await press(page, { do: 'review', template: 'LONG', weight: '20' });
  assert.match(dropped.text, /Bench Press \(Barbell\): an exercise with drop sets or failure sets can’t be swapped yet/);
  assert.match(dropped.text, /Bench Press \(Barbell\) stays the same for now, because Mort can’t use that swap/);
  assert.match((await press(dropped, { do: 'review' })).text, /Create Upper A \(Home\)\?/, 'the other swap is still there');

  t.hevy.edit(main, (r) => { r.exercises.reverse(); });
  const moved = await press(dropped, { do: 'review' });
  assert.match(moved.text, /The exercises in your main routine changed in Hevy, so Mort cleared your swaps/);
  assert.equal(moved.text.match(/Mort cleared your swaps/g)?.length, 1);
  assert.match(moved.text, /1 of 6 exercises done/, 'only the one that can\'t be swapped');
  assert.equal(t.hevy.writes().length, 0);
});

test('a set added to several exercises: reps from main, weights from home, warm-ups untouched, one write', async () => {
  const there = await linkUp();
  t.hevy.edit(there, (r) => { r.exercises[0]!.sets.unshift(set(15, 12, { type: 'warmup' })); });
  const before = structuredClone(there.exercises);
  t.hevy.edit(main, (r) => {
    r.exercises[0]!.sets.push(set(85, 4));
    r.exercises[1]!.sets.push(structuredClone(r.exercises[1]!.sets[1]!));
    r.exercises[3]!.sets.pop();
  });
  const review = await check();
  assert.match(dock(review), /3 exercises change/);
  assert.match(plain(review.text), /New set: 4 reps, 30 kg \(66\.1 lb\)\./);
  assert.match(plain(review.text), /The last set goes: 3 reps, 24 kg \(52\.9 lb\)\./);
  assert.equal(t.hevy.writes().length, 0, 'nothing before Apply');
  const done = await b.submit(review, /apply$/);
  assert.match(done.text, /Saved and checked/);
  assert.deepEqual(t.hevy.writes().map((w) => [w.method, w.path]), [['PUT', `/v1/routines/${there.id}`]]);
  assert.deepEqual(shape(there, 0), [['warmup', 15, 12], ['normal', 30, 8], ['normal', 30, 8], ['normal', 30, 6], ['normal', 30, 4]]);
  assert.deepEqual(shape(there, 1), Array(4).fill(['normal', 15.876, { start: 6, end: 10 }]));
  assert.deepEqual(shape(there, 3), [['normal', 24, 5], ['normal', 24, 5]]);
  for (const row of [2, 4, 5]) assert.deepEqual(there.exercises[row], before[row], 'the rest is as it was');
  assert.match(dock(await check()), /is up to date/);
});

test('one uneven change says exactly which set comes, and an exercise that stays the same keeps its warm-ups', async () => {
  const there = await linkUp();
  t.hevy.edit(main, (r) => { r.exercises[3]!.sets.push(set(110, 2)); });
  const review = await check();
  assert.match(dock(review), /Goblet Squat \(Kettlebell\): 3 to 4 sets New set: 2 reps, 24 kg \(52\.9 lb\)\. Nothing else changes\./);
  assert.match(dock(await b.submit(review, /apply$/)), /Goblet Squat \(Kettlebell\) now has 4 sets at 24 kg/);
  t.hevy.edit(main, (r) => { r.exercises[2]!.sets.pop(); });
  await b.submit(await check(), /apply$/);
  assert.deepEqual(shape(there, 2), [['warmup', 15, 12], ['normal', 30, 10], ['normal', 30, 10]]);
});

test('an exercise that isn\'t swapped gets main\'s new sets as they are, and the preview says which', async () => {
  const there = await linkUp();
  const before = structuredClone(there.exercises);
  t.hevy.edit(main, (r) => { r.exercises[2]!.sets.push(set(35, 6)); });
  const review = await check();
  assert.match(dock(review), /Dumbbell Row: 3 to 4 sets New set: 6 reps, 35 kg \(77\.2 lb\)\. Nothing else changes\./);
  assert.equal(t.hevy.writes().length, 0, 'nothing before Apply');
  assert.match(dock(await b.submit(review, /apply$/)), /Saved and checked Dumbbell Row now has 4 sets\./);
  assert.deepEqual(there.exercises[2], main.exercises[2]);
  for (const row of [0, 1, 3, 4, 5]) assert.deepEqual(there.exercises[row], before[row], 'the rest is as it was');
  assert.match(dock(await check()), /is up to date/);

  t.hevy.edit(main, (r) => { r.exercises[2]!.sets.push(set(35, 6), set(25, 12)); r.exercises[5]!.sets.push(set(null, 10), set(null, 10)); r.exercises[3]!.sets.push(set(110, 2)); });
  const more = await check();
  assert.match(dock(more), /3 exercises change Each one is marked above\. Nothing else changes\./);
  assert.match(plain(more.text), /New sets: 6 reps, 35 kg \(77\.2 lb\), then 12 reps, 25 kg \(55\.1 lb\)\./);
  assert.match(plain(more.text), /2 new sets, each 10 reps, bodyweight\./);
  assert.match(plain(more.text), /New set: 2 reps, 24 kg \(52\.9 lb\)\./, 'the swapped one keeps its own weight');
  await b.submit(more, /apply$/);
  assert.deepEqual([there.exercises[2], there.exercises[5]], [main.exercises[2], main.exercises[5]]);
  assert.equal(t.hevy.writes().length, 2);
});

test('weights raised by hand in both routines, then a set added in main: it comes over as it is', async () => {
  const there = await linkUp();
  for (const r of [main, there]) t.hevy.edit(r, (x) => { for (const s of x.exercises[2]!.sets) s.weight_kg! += 2.5; });
  assert.match(dock(await check()), /is up to date/);
  t.hevy.edit(main, (r) => { r.exercises[2]!.sets.push(set(37.5, 5)); });
  const review = await check();
  assert.match(dock(review), /Dumbbell Row: 3 to 4 sets New set: 5 reps, 37\.5 kg \(82\.7 lb\)\. Nothing else changes\./);
  await b.submit(review, /apply$/);
  assert.deepEqual(there.exercises[2], main.exercises[2]);
  assert.match(dock(await check()), /is up to date/);
  assert.equal(t.hevy.writes().length, 1);
});

test('an exercise that isn\'t swapped, with a weight changed here or an earlier one in main: as before', async () => {
  const there = await linkUp();
  t.hevy.edit(there, (r) => { r.exercises[2]!.sets.at(-1)!.weight_kg = 30; });
  t.hevy.edit(main, (r) => { r.exercises[2]!.sets.push(set(35, 6)); });
  assert.match(dock(await check()), /New set: 6 reps, 30 kg \(66\.1 lb\)\./, 'one weight here, so that one');
  t.hevy.edit(there, (r) => { r.exercises[2]!.sets.at(-1)!.weight_kg = 35; });
  const ask = /Needs you: Dumbbell Row Your working sets here don’t all have the same weight, so Mort can’t tell which weight a new set should have\. You can change it in Hevy\./;
  assert.match(dock(await check()), ask);
  t.hevy.edit(there, (r) => { r.exercises[2]!.sets.at(-1)!.weight_kg = 32.5; });
  assert.match(dock(await check()), /New set: 6 reps, 35 kg/, 'put back, so it matches again');
  t.hevy.edit(main, (r) => { r.exercises[2]!.sets[1]!.weight_kg = 32.5; });
  assert.match(dock(await check()), ask);
  assert.equal(t.hevy.writes().length, 0);
});

test('warm-ups changed in main are mentioned and left alone; drop sets need the lifter', async () => {
  const there = await linkUp();
  const before = structuredClone(there.exercises);
  t.hevy.edit(main, (r) => { r.exercises[0]!.sets.shift(); r.exercises[2]!.sets.shift(); });
  const warm = await check();
  assert.match(plain(warm.text), /Also different in main Bench Press \(Barbell\): warm-up sets changed in main\. Not copied\. Dumbbell Row: warm-up sets changed in main\. Not copied\./);
  assert.doesNotMatch(warm.text, /Apply change/);
  t.hevy.edit(main, (r) => { r.exercises[0]!.sets.push(set(50, 12, { type: 'dropset' })); });
  const drop = await check();
  assert.match(dock(drop), /Needs you: Bench Press \(Dumbbell\) This exercise changed in main, and it has a drop set or a failure set\. Mort leaves those to you\./);
  await b.submit(await b.submit(drop, /^\/link\/check$/, { 'choice:r0': 'home' }), /apply$/);
  const later = await check();
  assert.match(plain(later.text), /The drop sets or failure sets are different\. Mort leaves those to you\./);
  assert.doesNotMatch(later.text, /is up to date/);
  assert.deepEqual(there.exercises, before);
  assert.equal(t.hevy.writes().length, 0);
});

test('a drop set is shown beside the working sets, never counted as one, and copied with an exercise that stays the same', async () => {
  main.exercises[5]!.sets.push(set(null, 6, { type: 'dropset' }));
  const wheel = /Main gym: Ab Wheel Bodyweight, 10 reps Plus 1 drop set 3 sets Home: Ab Wheel Bodyweight, 10 reps Plus 1 drop set/;
  const review = await press(await fourSwaps(), { do: 'review' });
  assert.match(plain(review.text), wheel);
  const done = await b.submit(review, /apply$/);
  assert.match(plain(done.text), wheel);
  assert.deepEqual(home().exercises[5], main.exercises[5]);
  const same = await check();
  assert.match(plain(same.text), wheel);
  assert.match(dock(same), /is up to date/);
});

test('the safety checks hold for a change to several exercises: out of date, double tap, lost answer', async () => {
  const there = await linkUp();
  const more = () => t.hevy.edit(main, (r) => { r.exercises[0]!.sets.push(set(85, 4)); r.exercises[4]!.sets.push(structuredClone(r.exercises[4]!.sets[0]!)); });
  more();
  const old = await check();
  t.hevy.edit(there, (r) => { r.exercises[5]!.rest_seconds = 75; });
  assert.match(dock(await b.submit(old, /apply$/)), /Nothing was saved/);
  assert.equal(t.hevy.writes().length, 0);

  const review = await check();
  t.hevy.faults.push({ method: 'PUT', fault: 'drop-after' });
  const [unsure] = await Promise.all([b.submit(review, /apply$/), b.submit(review, /apply$/)]);
  assert.match((await b.submit(await b.get(unsure.url.split('?')[0]!), /check$/)).text, /Saved and checked/);
  assert.equal(t.hevy.writes().length, 1);
  assert.deepEqual([shape(there, 0).length, shape(there, 4).length], [4, 4]);

  more();
  t.hevy.opts.tamperNextWrite = true;
  assert.match((await b.submit(await check(), /apply$/)).text, /Hevy saved something, but it isn’t what you approved/);
});
