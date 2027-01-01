// FIXTURE TESTS. What the pages show and how they work without JavaScript, against a SIMULATED Hevy.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';
import { Browser, startApp } from './support/browser.ts';
import type { Page } from './support/browser.ts';
import { exercise, fullBody, pushDay, set } from './support/fake-hevy.ts';
import type { FakeRoutine } from './support/fake-hevy.ts';

let t: Awaited<ReturnType<typeof startApp>>;
let b: Browser;
let main: FakeRoutine;

beforeEach(async () => {
  t = await startApp();
  b = new Browser(t.cfg.baseUrl);
  main = t.hevy.add('user-a', 'Full Body', fullBody());
  await b.connect();
});
afterEach(() => t.close());

const three = (kg: number | null, reps = 8) => [set(kg, reps), set(kg, reps), set(kg, reps)];
const open = (query = '') => b.get(`/setup/${main.id}${query}`);
const press = (page: Page, typed: Record<string, string>) => b.submit(page, /^\/setup\//, typed);
const plain = (text: string) => text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/** The replacements on offer, without the card that keeps the exercise, and the one that is picked. */
const offered = (page: Page) => [...page.text.matchAll(/name="template" value="([^"]+)"/g)].map((m) => m[1]!).filter((v) => v !== 'keep');
const picked = (page: Page) => /name="template" value="([^"]*)" checked/.exec(page.text)?.[1];
const pressed = (page: Page) => /name="go" value="(\d+)" formnovalidate aria-pressed="true"/.exec(page.text)?.[1];
const typed = (page: Page, name: string) => new RegExp(`name="${name}"[^>]* value="([^"]*)"`).exec(page.text)?.[1];
const dock = (page: Page) => plain(/<div class="dock"[\s\S]*?<\/div><\/div>/.exec(page.text)?.[0] ?? '');
const link = async (weight = '14', gym = 'Home') => b.submit(await press(await open(), { do: 'review', template: 'DB-BENCH', weight, gym }), /apply$/);
const home = () => t.hevy.routines.find((r) => / \(.+\)$/.test(r.title))!;
const check = async () => b.submit(await b.get('/link'), /^\/link\/check$/);
const sets = (r: FakeRoutine, row: number, by: number) => t.hevy.edit(r, (x) => {
  const list = x.exercises[row]!.sets;
  if (by < 0) list.splice(by);
  else for (let i = 0; i < by; i++) list.push({ ...list[0]! });
});

test('setup opens with up to six replacements for the first exercise, the closest one first, and nothing swapped yet', async () => {
  const page = await open();
  assert.match(page.text, /Same muscles, different kit/);
  assert.equal(pressed(page), '0');
  const list = offered(page);
  assert.equal(list.length, 6);
  assert.equal(list[0], 'DB-BENCH');
  assert.equal(picked(page), '');
  assert.match(page.text, /Keep Bench Press \(Barbell\)/);
  for (const no of ['BB-BENCH', 'INCLINE-BB', 'CHEST-HOLD', 'OHP']) assert.ok(!list.includes(no), no);
  assert.equal(typed(page, 'weight'), '', 'Mort never guesses a weight');
});

test('choosing another exercise suggests for that one, starts it without a weight, and keeps the gym\'s name', async () => {
  const page = await press(await open(), { go: '1', gym: 'Garage', weight: '14' });
  assert.equal(pressed(page), '1');
  assert.deepEqual(offered(page), ['GOBLET-DB', 'SQUAT', 'LAST']);
  assert.equal(typed(page, 'weight'), '');
  assert.equal(typed(page, 'gym'), 'Garage');
  assert.match(page.text, /What do you do at Garage instead\?/);
  assert.match(page.url, /#row$/, 'and the page stays where the lifter was');
});

test('search finds any exercise counted in reps, and everything typed is still there afterwards', async () => {
  const found = await press(await open(), { do: 'find', q: 'press', gym: 'Garage', weight: '12.5', unit: 'lb' });
  assert.ok(offered(found).includes('BB-BENCH') && offered(found).includes('OHP'), 'any muscle and any equipment');
  assert.ok(!offered(found).includes('CHEST-HOLD'));
  assert.deepEqual([typed(found, 'q'), typed(found, 'gym'), typed(found, 'weight')], ['press', 'Garage', '12.5']);
  assert.match(found.text, /value="lb" checked/);
  const back = await press(found, { do: 'suggest' });
  assert.equal(offered(back).length, 6);
  assert.deepEqual([typed(back, 'q'), typed(back, 'gym'), typed(back, 'weight')], ['', 'Garage', '12.5']);
});

test('search shows twelve at most and says how many there are; no match says what to try', async () => {
  const many = await press(await open(), { do: 'find', q: 'filler' });
  assert.equal(offered(many).length, 12);
  assert.match(many.text, /12 of 205 matches/);
  assert.match(many.text, /Add a word to narrow it down/);
  const none = await press(many, { do: 'find', q: 'zzz' });
  assert.deepEqual(offered(none), []);
  assert.match(none.text, /No exercise counted in reps matches “zzz”/);
  assert.match((await press(none, { do: 'review' })).text, /Pick at least one exercise to swap\./);
});

test('Enter searches after typing in the search box, and goes on to the review anywhere else', async () => {
  const found = await press(await open(), { do: 'enter', q: 'floor' });
  assert.deepEqual(offered(found), ['FLOOR']);
  const review = await press(found, { do: 'enter', template: 'FLOOR', weight: '16' });
  assert.match(review.text, /Create Full Body \(Home\)\?/);
  assert.equal(t.hevy.writes().length, 0);
});

test('a problem is shown on the form, with everything typed still there', async () => {
  const page = await press(await open(), { do: 'review', gym: 'Garage', template: 'FLOOR', weight: 'heavy' });
  assert.equal(page.status, 409);
  assert.match(page.text, /role="alert"><h2>Mort stopped here\. Nothing was saved\.<\/h2>/);
  assert.match(page.text, /Enter the weight as a number, like 12 or 12\.5\./);
  assert.deepEqual([typed(page, 'gym'), typed(page, 'weight'), picked(page)], ['Garage', 'heavy', 'FLOOR']);
});

test('Go back from the review returns to the same answers', async () => {
  const review = await press(await open(), { do: 'review', gym: 'Garage', template: 'FLOOR', weight: '25', unit: 'lb' });
  const back = await b.get(/class="btn quiet" href="([^"]+)">Go back/.exec(review.text)![1]!.replaceAll('&amp;', '&'));
  assert.deepEqual([typed(back, 'gym'), picked(back), pressed(back)], ['Garage', 'FLOOR', '0']);
  const again = await press(back, { do: 'review' });
  assert.match(again.text, /11\.34 kg \(25 lb\)/, 'the same weight, whatever unit it was typed in');
});

test('exercises Mort can\'t swap say why, and setup starts at the first one it can', async () => {
  main = t.hevy.add('user-a', 'Mixed', [
    exercise('OHP', [...three(40), set(20, 12, { type: 'dropset' })]),
    exercise('PLANK', [set(null, null, { duration_seconds: 60 })]),
    exercise('BB-BENCH', three(40)),
  ]);
  assert.equal(pressed(await open()), '2');
  const drop = await open('?row=0');
  assert.match(drop.text, /It has a drop set or a failure set, and Mort leaves those to you\. It stays the same in your copy\./);
  assert.match((await open('?row=1')).text, /It isn’t counted in reps/);
  for (const page of [drop, await open('?row=1')]) assert.doesNotMatch(page.text, /name="template"|name="weight"/);
  assert.equal(pressed(await open('?row=99')), '2', 'an exercise that isn\'t there');
});

test('a replacement without a weight says only that, and a weight typed for another pick is never sent', async () => {
  const page = await press(await open(), { do: 'find', q: 'p' });
  const cards = [...page.text.matchAll(/class="(opt [^"]*)"><input class="vh" type="radio" name="template" value="([^"]+)"/g)];
  const without = cards.filter(([, look]) => look!.includes('no-weight')).map(([, , id]) => id);
  assert.ok(without.includes('PUSHUP') && without.includes('RING-PUSHUP') && !without.includes('DB-BENCH') && !without.includes('keep'));
  assert.equal(page.text.match(/<p>Hevy doesn’t keep a weight for this one\.<\/p>/g)?.length, without.length);
  assert.doesNotMatch(page.text, /Leave the weight empty/);
  // The style sheet hides the weight for these, so it works without JavaScript. The field itself is still sent.
  assert.match(readFileSync('public/mort.css', 'utf8'), /\.bench:has\(:is\(\.opt:nth-child\(1\),\.no-weight\)>:checked\) \.weight\{display:none\}/);

  for (const weight of ['30', 'heavy', '99999999']) {
    const other = await press(page, { go: '1', template: 'RING-PUSHUP', weight });
    assert.match(plain(other.text), /Bench Press \(Barbell\) Ring Push Up, no weight/);
    assert.match(other.text, /1 of \d exercises done/, weight);
    const review = await press(page, { do: 'review', template: 'RING-PUSHUP', weight });
    assert.match(plain(review.text), /Home: Ring Push Up Bodyweight, /, weight);
  }
  const made = await b.submit(await press(page, { do: 'review', template: 'RING-PUSHUP', weight: '30' }), /apply$/);
  assert.match(made.text, /Home routine created/);
  assert.ok(home().exercises[0]!.sets.every((s) => s.weight_kg === null));
});

test('the weight typed earlier is back when an exercise that takes one is picked again', async () => {
  let page = await press(await open(), { go: '1', template: 'RING-PUSHUP', weight: '30' });
  page = await press(page, { go: '0' });
  assert.equal(typed(page, 'weight'), '30');
  assert.match(plain((await press(page, { do: 'review', template: 'DB-BENCH' })).text), /Home: Bench Press \(Dumbbell\) 30 kg/);
});

test('from 4 routines on, setup says what a free account holds, and nothing is blocked', async () => {
  const note = (n: number) => `Free Hevy accounts can keep 4 routines, and you have ${n}. Mort adds one, so delete one you don’t need in Hevy first. With Hevy Pro you can go on.`;
  for (let i = 2; i <= 3; i++) t.hevy.add('user-a', `Day ${i}`, pushDay());
  assert.doesNotMatch((await b.get('/setup')).text, /Free Hevy accounts/, '3 routines');
  for (const n of [4, 5]) {
    // One Mort can't read takes up a place as well.
    t.hevy.add('user-a', `Day ${n}`, pushDay(), n === 5 ? { raw: { exercises: 'odd' } } : {});
    const page = (await b.get('/setup')).text;
    assert.ok(plain(page).includes(note(n)), `${n} routines`);
    assert.ok(page.indexOf('Free Hevy accounts') < page.indexOf('class="rt pane"'), 'above the routines');
    assert.equal(page.match(/class="rt pane" href/g)?.length, 4, 'all of them can still be picked');
  }
  t.hevy.opts.freeLimit = 99;
  assert.match((await link()).text, /Home routine created/, 'with Hevy Pro');
});

test('nothing to suggest: the page asks to search', async () => {
  main = t.hevy.add('user-a', 'Odd', [exercise('T3', three(20))]);
  const page = await open();
  assert.deepEqual(offered(page), []);
  assert.match(page.text, /Hevy has no exercise for the same muscle with other equipment\. Search for one by name\./);
});

test('a routine without exercises has nothing to swap', async () => {
  main = t.hevy.add('user-a', 'Empty', []);
  const page = await open();
  assert.equal(page.status, 200);
  assert.match(page.text, /Empty has no exercises/);
});

test('pictures follow Hevy\'s equipment, are looked up only when needed, and belong to signed-in lifters', async () => {
  const at = async (id: string) => (await b.request(`/pic/${id}`)).headers.get('location');
  const list = await b.get('/setup');
  assert.match(list.text, /src="\/pic\/BB-BENCH"/, 'the list doesn\'t wait for the exercise names');
  assert.equal(t.hevy.calls.filter((c) => c.path.includes('exercise_templates')).length, 0);
  const all = await Promise.all(['BB-BENCH', 'DB-BENCH', 'PLANK', 'ABWHEEL', 'not-there'].map(at));
  assert.deepEqual(all, ['barbell', 'pair', 'mat', 'wheel', 'wheel'].map((n) => `/img/${n}.webp`));
  const reads = t.hevy.calls.filter((c) => c.path.includes('exercise_templates')).length;
  assert.ok(reads > 0 && reads <= 3, `one read of the list for all of them, not one each: ${reads}`);
  assert.match((await b.get('/setup')).text, /src="\/img\/barbell\.webp"/, 'and the next page has them at once');
  assert.equal((await new Browser(t.cfg.baseUrl).get('/pic/BB-BENCH')).status, 404);
});

test('a picture Hevy can\'t answer for is a wheel, and isn\'t remembered', async () => {
  t.hevy.faults.push(...Array(8).fill({ method: 'GET', fault: 'status:500' }));
  const res = await b.request('/pic/BB-BENCH');
  assert.equal(res.headers.get('location'), '/img/wheel.webp');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  t.hevy.faults.length = 0;
  assert.equal((await b.request('/pic/BB-BENCH')).headers.get('location'), '/img/barbell.webp');
});

test('30 routines: all of them are there, and long names are shown in full', async () => {
  const long = 'Upper Body Strength and Hypertrophy, Week 3 of 12, Deload if Sleep Was Bad';
  t.hevy.opts.freeLimit = 99;
  for (let i = 1; i < 29; i++) t.hevy.add('user-a', `Week ${i}`, pushDay());
  t.hevy.add('user-a', long, pushDay());
  const page = await b.get('/setup');
  assert.equal(page.text.match(/class="rt pane"/g)?.length, 30);
  assert.ok(page.text.includes(`<b>${long}</b>`));
});

test('15 exercises and long names: every row on the review, and the change lands on the right one', async () => {
  const ids = ['LONG', 'BB-BENCH', 'GOBLET', 'RING-ROW', 'CURL', 'ABWHEEL', 'OHP', 'SQUAT', 'FLY', 'CRUNCH', 'PLANK', 'MACHINE-PRESS', 'DB-ROW', 'PLATE-PRESS', 'LAST'];
  main = t.hevy.add('user-a', 'Everything on One Very Long Day', ids.map((id, i) => exercise(id, id === 'PLANK' ? [set(null, null, { duration_seconds: 60 })] : three(20 + i))));
  const gym = 'Grandparents’ garage in the mountains';
  const review = await press(await open('?row=1'), { do: 'review', template: 'DB-BENCH', weight: '27.5', unit: 'lb', gym });
  assert.equal(review.text.match(/<div class="cell h">/g)?.length, 15);
  assert.match(plain(review.text), /Single Arm Half Kneeling Landmine Press with Slow Eccentric and Pause at the Top/);
  assert.ok(review.text.includes(`Create ${gym} routine`));
  assert.match((await b.submit(review, /apply$/)).text, /routine created/);
  sets(main, 12, 1);
  const change = await check();
  assert.match(dock(change), /Dumbbell Row: 3 to 4 sets/);
  const done = await b.submit(change, /apply$/);
  assert.match(dock(done), /Dumbbell Row now has 4 sets at 32 kg \(70\.5 lb\)/);
  assert.deepEqual(home().exercises.map((e) => e.sets.length), [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 1, 3, 4, 3, 3]);
});

test('pounds and kilos are both shown, on both sides, from review to result', async () => {
  const done = await link('12.5');
  for (const page of [done, await b.get('/link')]) {
    assert.match(plain(page.text), /40 kg \(88\.2 lb\), 8 reps/);
    assert.match(plain(page.text), /12\.5 kg \(27\.6 lb\), 8 reps/);
  }
});

test('My routine shows both names and the last confirmed sets without asking Hevy', async () => {
  await link('14', 'Garage');
  t.hevy.calls.length = 0;
  const page = await b.get('/link');
  assert.match(page.text, /<h1 class="">Full Body<\/h1>/);
  assert.match(page.text, /<h2 class="[^"]*">Full Body \(Garage\)<\/h2>/);
  assert.match(page.text, /This is how Mort last confirmed both routines/);
  assert.equal(t.hevy.calls.length, 0);
  assert.doesNotMatch(page.text, /Link a gym/, 'there is one pair at a time');
  assert.equal((await b.get('/setup')).url, '/link');
  assert.equal((await b.get(`/setup/${main.id}`)).url, '/link');
});

test('one set fewer: shown before it goes, and the weight stays', async () => {
  await link();
  sets(main, 0, -1);
  const page = await check();
  assert.match(dock(page), /Bench Press \(Dumbbell\): 3 to 2 sets 14 kg \(30\.9 lb\) is kept\. Nothing else changes\./);
  assert.match(page.text, /<i class="off"><\/i>/);
  assert.match(dock(await b.submit(page, /apply$/)), /now has 2 sets at 14 kg/);
  assert.deepEqual(home().exercises[0]!.sets.map((s) => s.weight_kg), [14, 14]);
});

test('several exercises need an answer: each is asked, one answer doesn\'t undo another, and nothing is written before Apply', async () => {
  await link();
  for (const row of [0, 2]) { sets(main, row, 1); sets(home(), row, -1); }
  t.hevy.calls.length = 0;
  const asked = await check();
  assert.match(dock(asked), /2 exercises need you/);
  assert.equal(asked.text.match(/type="radio" form="choices"/g)?.length, 4);
  const names = [...new Set([...asked.text.matchAll(/form="choices" name="(choice:[^"]+)"/g)].map((m) => m[1]!))];
  const first = await b.submit(asked, /^\/link\/check$/, { [names[0]!]: 'main' });
  assert.match(dock(first), /Bench Press \(Dumbbell\): 2 to 4 sets .*1 other exercise still needs you/);
  const both = await b.submit(first, /^\/link\/check$/, { [names[1]!]: 'home' });
  assert.match(dock(both), /Bench Press \(Dumbbell\): 2 to 4 sets/);
  assert.match(plain(both.text), /Stays as it is\./);
  assert.equal(t.hevy.writes().length, 0);
  await b.submit(both, /apply$/);
  assert.deepEqual(home().exercises.map((e) => e.sets.length), [4, 3, 2, 3, 3]);
});

test('every warning from the earlier design is still there', async () => {
  const created = await link();
  assert.match(plain(created.text), /Mort can’t see a note on the whole routine, so it didn’t check that\./);
  const folded = /<details class="memo fold">[\s\S]*?<\/details>/.exec(created.text)![0];
  assert.match(folded, /these match what you approved/);
  assert.doesNotMatch(folded, /Refresh Hevy/);
  assert.match(dock(created), /Refresh Hevy before you edit this routine there\. A page that was already open can overwrite this change\./, 'always on screen, never folded away');
  t.hevy.edit(main, (r) => { r.exercises.push(exercise('CRUNCH', three(5, 12))); r.exercises[1]!.rest_seconds = 45; });
  const also = await check();
  assert.match(also.text, /Also different in main/);
  assert.match(plain(also.text), /Crunch \(Weighted\) is new in main/);
  sets(main, 0, 1);
  t.hevy.faults.push({ method: 'PUT', fault: 'drop-after' });
  const unsure = await b.submit(await check(), /apply$/);
  assert.match(plain(unsure.text), /Mort doesn’t know yet whether this was saved, and won’t send it again until it does\./);
  assert.match((await b.submit(unsure, /check$/)).text, /Saved and checked/);
});

test('no fade between pages: Chrome drops every tap while one runs', () => {
  assert.doesNotMatch(readFileSync('public/mort.css', 'utf8'), /@view-transition/);
});
