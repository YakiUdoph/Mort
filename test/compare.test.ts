// FIXTURE TESTS. Pure comparison logic on made-up routines.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basis, compare } from '../src/core/compare.ts';
import type { Choices, LinkRow } from '../src/core/compare.ts';
import { draftTarget, plannedTarget, updateBody } from '../src/core/payload.ts';
import type { Routine, RoutineExercise, RoutineSet } from '../src/hevy/types.ts';

const s = (weightKg: number | null, reps: number | null = 8, extra: Partial<RoutineSet> = {}): RoutineSet => ({
  type: 'normal', weightKg, reps, repRange: null, distanceMeters: null, durationSeconds: null, customMetric: null, ...extra,
});
const times = (n: number, set: RoutineSet) => Array.from({ length: n }, () => ({ ...set }));
const ex = (templateId: string, sets: RoutineSet[], extra: Partial<RoutineExercise> = {}): RoutineExercise => ({
  templateId, title: templateId, supersetId: null, restSeconds: 90, notes: [], sets, ...extra,
});
const routine = (id: string, exercises: RoutineExercise[]): Routine => ({
  id, title: id, folderId: null, updatedAt: '2026-12-30T00:00:00Z', exercises, fidelity: [],
});
const link = (pairs: [RoutineExercise, RoutineExercise][]): LinkRow[] => pairs.map(([source, target], i) => ({
  rowId: `r${i}`, swapped: source.templateId !== target.templateId, sourceType: 'weight_reps', targetType: 'weight_reps', source, target,
}));

const bench = (n: number, set = s(80)) => ex('barbell', times(n, set));
const home = (n: number, set = s(12)) => ex('dumbbell', times(n, set), { notes: ['Neutral grip'] });
const base = link([[bench(3), home(3)]]);
const run = (main: RoutineExercise[], there: RoutineExercise[], choices: Choices = {}, rows = base) =>
  compare(rows, routine('main', main), routine('home', there), choices);
const only = (main: RoutineExercise, there: RoutineExercise, choices: Choices = {}, rows = base) => run([main], [there], choices, rows).rows[0]!.outcome;
const warm = (weightKg: number, reps = 10) => s(weightKg, reps, { type: 'warmup' });
/** What the home exercise would be after the change, as [type, weight, reps]. Or the reason there is none. */
const after = (o: ReturnType<typeof only>) => (o.kind === 'propose' ? o.sets.map((x) => [x.type, x.weightKg, x.reps]) : o.kind === 'manual' ? o.reason : o.kind);
/** One pair: as it was on both sides, then as it is now. */
const change = (was: RoutineSet[], wasHome: RoutineSet[], now: RoutineSet[], nowHome = wasHome, choices: Choices = {}) =>
  only(ex('barbell', now), ex('dumbbell', nowHome), choices, link([[ex('barbell', was), ex('dumbbell', wasHome)]]));

test('main 3 to 4 proposes 4 at home', () => {
  assert.deepEqual(only(bench(4), home(3)), { kind: 'propose', from: 3, to: 4, sets: times(4, s(12)) });
});
test('main 4 to 3 proposes one fewer', () => {
  assert.deepEqual(only(bench(2), home(3)), { kind: 'propose', from: 3, to: 2, sets: times(2, s(12)) });
});
test('no change, and a load change in main, propose nothing', () => {
  assert.equal(only(bench(3), home(3)).kind, 'unchanged');
  assert.equal(only(bench(3, s(85)), home(3)).kind, 'unchanged');
});
test('a home-only change stays local', () => {
  assert.deepEqual(only(bench(3), home(5)), { kind: 'kept_local', main: 3, home: 5 });
});
test('identical independent changes converge without a write', () => {
  assert.equal(only(bench(4), home(4)).kind, 'converged');
});
test('different changes on both sides need a decision', () => {
  assert.deepEqual(only(bench(4), home(5)), { kind: 'conflict', priorMain: 3, priorHome: 3, main: 4, home: 5, noMain: null });
  assert.deepEqual(only(bench(4), home(5), { r0: 'main' }), { kind: 'propose', from: 5, to: 4, sets: times(4, s(12)) });
  assert.equal(only(bench(4), home(5), { r0: 'home' }).kind, 'keep_home');
});
test('changed reps, drop sets and mixed home weights stop for review', () => {
  assert.equal(only(bench(3, s(80, 10)), home(3)).kind, 'manual');
  assert.equal(only(bench(4, s(80, 10)), home(3)).kind, 'manual');
  assert.equal(only(ex('barbell', [s(80), s(80), s(80), s(40, 8, { type: 'dropset' })]), home(3)).kind, 'manual');
  assert.equal(only(bench(4), ex('dumbbell', [s(12), s(12), s(14)])).kind, 'manual');
});
test('a rep change already made by hand at home is recognised', () => {
  assert.equal(only(bench(3, s(80, 10)), home(3, s(12, 10))).kind, 'converged');
});
test('exercises that are not counted in reps are left alone', () => {
  const rows = base.map((r) => ({ ...r, sourceType: 'duration' }));
  assert.equal(run([bench(4)], [home(3)], {}, rows).rows[0]!.outcome.kind, 'manual');
});
test('a removed exercise on either side blocks every write', () => {
  assert.match(run([ex('other', times(3, s(1)))], [home(3)]).blockers[0]!, /no longer in your main/);
  assert.match(run([bench(4)], [ex('other', times(3, s(1)))]).blockers[0]!, /no longer in your home/);
});
test('repeated exercises: untouched copies are fine, a changed copy is ambiguous', () => {
  const rows = link([[bench(3), home(3)], [ex('squat', times(3, s(100))), ex('squat', times(3, s(60)))], [ex('squat', times(5, s(50))), ex('squat', times(5, s(30)))]]);
  const [a, b] = [rows[1]!, rows[2]!];
  const ok = run([bench(4), a.source, b.source], [home(3), a.target, b.target], {}, rows);
  assert.equal(ok.blockers.length, 0);
  assert.equal(ok.rows[0]!.outcome.kind, 'propose');
  const swapped = run([bench(4), b.source, a.source], [home(3), a.target, b.target], {}, rows);
  assert.match(swapped.blockers[0]!, /more than once/);
});
test('reordering unique exercises still finds the right row; additions are only reported', () => {
  const rows = link([[bench(3), home(3)], [ex('row', times(3, s(60))), ex('row', times(3, s(30)))]]);
  const p = run([rows[1]!.source, bench(4), ex('curl', times(3, s(10)))], [ex('extra', times(1, s(5))), rows[1]!.target, home(3)], {}, rows);
  assert.equal(p.blockers.length, 0);
  assert.deepEqual(p.rows[0]!.outcome, { kind: 'propose', from: 3, to: 4, sets: times(4, s(12)) });
  assert.equal(p.rows[0]!.targetIndex, 2);
  assert.ok(p.notices.some((n) => /curl is new/.test(n)) && p.notices.some((n) => /order changed/.test(n)));
});
test('the update body repeats the home set and carries every other field through', () => {
  const mixed = ex('press', [s(20, 10, { type: 'warmup' }), s(40, null, { repRange: { start: 6, end: 10 } })], { supersetId: 0, notes: ['a', 'b'], restSeconds: null });
  const rows = link([[bench(3), home(3)], [mixed, mixed]]);
  const there = routine('home', [home(3, s(14)), mixed]);
  const p = compare(rows, routine('main', [bench(4), mixed]), there);
  const body = updateBody(there, plannedTarget(there, p)).routine;
  assert.deepEqual(body.exercises[0]!.sets.map((x) => x.weight_kg), [14, 14, 14, 14]);
  assert.deepEqual(body.exercises[0]!.pinned_notes, [{ content: 'Neutral grip' }]);
  assert.deepEqual(body.exercises[1], {
    exercise_template_id: 'press', superset_id: 0, rest_seconds: null, pinned_notes: [{ content: 'a' }, { content: 'b' }],
    sets: [
      { type: 'warmup', weight_kg: 20, reps: 10 },
      { type: 'normal', weight_kg: 40, rep_range: { start: 6, end: 10 } },
    ],
  });
  assert.equal('notes' in body, false, 'notes are not sent when Hevy did not return them');
});

test('uneven weights in main: a new set takes its reps from main and the one weight from home', () => {
  const was = [s(80, 8), s(80, 8), s(82.5, 6)];
  const there = [s(30, 8), s(30, 8), s(30, 6)];
  assert.deepEqual(after(change(was, there, [...was, s(85, 5)])), [['normal', 30, 8], ['normal', 30, 8], ['normal', 30, 6], ['normal', 30, 5]]);
  assert.deepEqual(after(change(was, there, was.slice(0, 2))), [['normal', 30, 8], ['normal', 30, 8]]);
  assert.equal(change(was, there, [s(80, 8), s(80, 8), s(85, 6)]).kind, 'unchanged', 'only a weight changed');
  assert.equal(change(was, there.map((x) => ({ ...x, weightKg: null })), [...was, s(85, 5)]).kind, 'propose', 'no weight is one weight too');
});

test('a set put in, or taken out, anywhere but at the end stops when the reps differ', () => {
  const was = [s(80, 10), s(80, 8), s(80, 6)];
  const there = [s(30, 10), s(30, 8), s(30, 6)];
  for (const now of [[s(80, 10), s(80, 10), s(80, 8), s(80, 6)], [s(80, 8), s(80, 6)], [s(80, 10), s(80, 9), s(80, 6), s(80, 5)]]) {
    assert.match(String(after(change(was, there, now))), /Both the reps and the set count changed/);
  }
});

test('a new set asks when its reps or weight aren\'t clear', () => {
  const was = [s(80, 8), s(80, 8), s(80, 8)];
  const own = [s(30, 12), s(30, 12), s(30, 12)];
  assert.deepEqual(after(change(was, own, [...was, s(80, 8)])), times(4, s(30, 12)).map((x) => [x.type, x.weightKg, x.reps]), 'other reps here, but all the same on both sides');
  assert.match(String(after(change(was, own, [...was, s(80, 5)]))), /reps here are different from main/);
  assert.match(String(after(change(was, [s(30, 12), s(30, 10), s(30, 8)], [...was, s(80, 8)]))), /reps here are different from main/);
  assert.match(String(after(change(was, [s(30), s(30), s(32.5)], [...was, s(80)]))), /don’t all have the same weight/);
  assert.match(String(after(change(was, was, [...was, s(80)], [warm(20)], { r0: 'main' }))), /conflict/, 'nothing here to copy a weight from');
  assert.equal(change(was, [s(11.34), s(11.3398), s(11.34)], [...was, s(80)]).kind, 'propose', 'rounded pounds are the same weight');
});

test('taking a set out of uneven home weights asks when it isn\'t clear which one', () => {
  const sets = [s(80), s(80), s(82.5)];
  assert.deepEqual(after(change(sets, sets, sets.slice(0, 2))), [['normal', 80, 8], ['normal', 80, 8]], 'the last one went');
  assert.match(String(after(change(sets, sets, sets.slice(1)))), /can’t tell which set to remove/);
  assert.equal(change(sets, times(3, s(30)), sets.slice(1)).kind, 'propose', 'with one weight here it makes no difference');
});

/** An exercise that isn't swapped and was the same on both sides, then as it is now. */
const unswapped = (was: RoutineSet[], now: RoutineSet[], nowHome = was, choices: Choices = {}) =>
  only(ex('row', now), ex('row', nowHome), choices, link([[ex('row', was), ex('row', was)]]));
const list = (sets: RoutineSet[]) => sets.map((x) => [x.type, x.weightKg, x.reps]);
const uneven = [s(30, 10), s(30, 10), s(32.5, 8)];
const NO_WEIGHT = /don’t all have the same weight, so Mort can’t tell which weight a new set should have/;

test('not swapped, same sets on both sides: main\'s new sets come over as they are', () => {
  for (const [was, added] of [
    [uneven, [s(35, 6)]], [uneven, [s(32.5, 8)]], [uneven, [s(35, 6), s(25, 12)]],
    [times(3, s(80)), [s(85)]], [times(3, s(80)), [s(80)]], [times(3, s(80)), [s(85, 5), s(60, 12)]],
    [times(3, s(null, 10)), [s(10, 6)]], [times(2, s(40, null, { repRange: { start: 6, end: 10 } })), [s(45, null, { repRange: { start: 4, end: 6 } })]],
  ] as const) {
    const now = [...was, ...added];
    assert.deepEqual(unswapped([...was], now), { kind: 'propose', from: was.length, to: now.length, sets: now, fromMain: true });
    assert.equal(unswapped([...was], now, [...was], { r0: 'home' }).kind, 'keep_home');
  }
  const own = [warm(15), ...uneven, warm(10)];
  assert.deepEqual(after(unswapped([warm(20), ...uneven], [...uneven, s(35, 6)], own)), list([...own, s(35, 6)]), 'warm-ups don\'t matter and stay where they are');
  assert.equal(unswapped(uneven, [...uneven, s(35, 6)], [s(30.009, 10), s(30, 10), s(32.5, 8)]).kind, 'propose', 'rounded pounds are the same weight');
});

test('a copy that had other sets before, and now has the ones main had, counts as the same', () => {
  const rows = link([[ex('row', uneven), ex('row', uneven.slice(0, 2))]]);
  assert.deepEqual(after(only(ex('row', [...uneven, s(35, 6)]), ex('row', uneven), {}, rows)), list([...uneven, s(35, 6)]));
  assert.equal(only(ex('row', [...uneven, s(35, 6)]), ex('row', uneven.slice(0, 2)), {}, rows).kind, 'propose', 'the earlier rule still applies to the shorter one');
  assert.deepEqual(after(only(ex('row', [...uneven, s(35, 6)]), ex('row', uneven.slice(0, 2)), {}, rows)), list([s(30, 10), s(30, 10), s(30, 8), s(30, 6)]));
});

test('not swapped, but the weight or reps were changed in the copy: as before', () => {
  const even = times(3, s(80));
  assert.deepEqual(unswapped(even, [...even, s(85)], times(3, s(75))), { kind: 'propose', from: 3, to: 4, sets: times(4, s(75)) }, 'your own weight');
  assert.match(String(after(unswapped(even, [...even, s(85)], [s(80), s(80), s(75)]))), NO_WEIGHT);
  assert.match(String(after(unswapped(uneven, [...uneven, s(35, 6)], [s(30, 10), s(30, 10), s(35, 8)]))), NO_WEIGHT);
  assert.match(String(after(unswapped(uneven, [...uneven, s(35, 6)], [s(30.02, 10), s(30, 10), s(32.5, 8)]))), NO_WEIGHT, 'more than rounding');
  assert.deepEqual(unswapped(even, [...even, s(85)], times(3, s(80, 12))), { kind: 'propose', from: 3, to: 4, sets: times(4, s(80, 12)) }, 'your own reps');
  assert.equal(unswapped(even, [...even, s(85)], times(2, s(80))).kind, 'conflict', 'another number of sets');
});

test('changed by hand in both routines since the last confirmation, then a set added in main: it comes over', () => {
  const raised = [s(32.5, 10), s(32.5, 10), s(35, 8)];
  const reps = [s(30, 12), s(30, 12), s(32.5, 10)];
  const both = [s(35, 6), s(35, 6), s(30, 12)];
  for (const now of [raised, reps, both, times(3, s(40, 5))]) {
    for (const added of [[s(37.5, 5)], [s(37.5, 5), s(20, 15)]]) {
      const main = [...now, ...added];
      assert.deepEqual(unswapped(uneven, main, now), { kind: 'propose', from: 3, to: main.length, sets: main, fromMain: true });
      assert.equal(unswapped(uneven, main, now, { r0: 'home' }).kind, 'keep_home');
    }
  }
  assert.match(String(after(change(uneven, uneven, [...reps, s(37.5, 5)], reps))), /Both the reps and the set count changed/, 'not when it is swapped');
  const drop = s(20, 12, { type: 'dropset' });
  assert.match(String(after(unswapped([...uneven, drop], [...raised, drop, s(37.5, 5)], [...raised, drop]))), /drop set or a failure set/);
  const timed = link([[ex('row', uneven), ex('row', uneven)]]).map((r) => ({ ...r, sourceType: 'duration', targetType: 'duration' }));
  assert.match(String(after(only(ex('row', [...raised, s(37.5, 5)]), ex('row', raised), {}, timed))), /not counted in reps/);
});

test('changed in one routine only, or not the same way, then a set added in main: as before', () => {
  const raised = [s(32.5, 10), s(32.5, 10), s(35, 8)];
  assert.match(String(after(unswapped(uneven, [...raised, s(37.5, 6)]))), NO_WEIGHT, 'weights raised only in main');
  assert.match(String(after(unswapped(uneven, [...uneven, s(35, 6)], raised))), NO_WEIGHT, 'weights raised only in the copy');
  assert.match(String(after(unswapped(uneven, [...raised, s(37.5, 6)], [s(32.5, 10), s(32.5, 10), s(37.5, 8)]))), NO_WEIGHT, 'one raised further here');
  assert.match(String(after(unswapped(uneven, [s(30, 12), s(30, 12), s(32.5, 10), s(35, 6)]))), /Both the reps and the set count changed/, 'reps changed only in main');
  const even = times(3, s(80));
  assert.deepEqual(unswapped(even, times(4, s(85)), even), { kind: 'propose', from: 3, to: 4, sets: times(4, s(80)) }, 'raised only in main, one weight');
  assert.deepEqual(unswapped(even, times(4, s(80)), times(3, s(85))), { kind: 'propose', from: 3, to: 4, sets: times(4, s(85)) }, 'raised only in the copy, one weight');
});

test('a set removed in the copy while main got one: asks, as before', () => {
  const now = [...uneven, s(35, 6)];
  assert.deepEqual(unswapped(uneven, now, uneven.slice(0, 2)), { kind: 'conflict', priorMain: 3, priorHome: 3, main: 4, home: 2, noMain: null });
  assert.deepEqual(unswapped(times(3, s(80)), times(4, s(80)), times(2, s(80))), { kind: 'conflict', priorMain: 3, priorHome: 3, main: 4, home: 2, noMain: null });
  // The lifter kept 3 here when main had 4. One more in main is still theirs to decide.
  const kept = link([[ex('row', now), ex('row', uneven)]]);
  assert.match(String(after(only(ex('row', [...now, s(37.5, 5)]), ex('row', uneven), {}, kept))), NO_WEIGHT);
});

test('not swapped, but main\'s earlier sets changed too: as before', () => {
  const even = times(3, s(80));
  assert.deepEqual(unswapped(even, times(4, s(85))), { kind: 'propose', from: 3, to: 4, sets: times(4, s(80)) }, 'the weight here is kept');
  assert.match(String(after(unswapped(uneven, [s(32.5, 10), s(32.5, 10), s(35, 8), s(35, 6)]))), NO_WEIGHT);
  assert.match(String(after(unswapped([s(30), s(30), s(32.5)], [s(30), s(30), s(30), s(32.5)]))), NO_WEIGHT, 'put in before the last one');
  assert.match(String(after(unswapped(uneven, [s(30, 12), ...uneven.slice(1), s(35, 6)]))), /Both the reps and the set count changed/);
  assert.deepEqual(after(unswapped(uneven, uneven.slice(0, 2))), list(uneven.slice(0, 2)), 'one fewer');
  const drop = s(20, 12, { type: 'dropset' });
  assert.match(String(after(unswapped([...uneven, drop], [...uneven, drop, s(35, 6)]))), /drop set or a failure set/);
});

test('swapped, even with the very same sets on both sides: as before', () => {
  assert.match(String(after(change(uneven, uneven, [...uneven, s(35, 6)]))), NO_WEIGHT);
  const even = times(3, s(80));
  assert.deepEqual(change(even, even, [...even, s(85, 5)]), { kind: 'propose', from: 3, to: 4, sets: [...even, s(80, 5)] });
});

test('a preview says so when new sets come over as they are', () => {
  const at = (now: RoutineSet[]) => {
    const main = routine('main', [ex('row', now)]);
    return [main, compare(link([[ex('row', uneven), ex('row', uneven)]]), main, routine('home', [ex('row', uneven)]))] as const;
  };
  assert.match(basis(...at([...uneven, s(35, 6)])), /^[0-9a-f]{64}\+sets$/);
  assert.match(basis(...at(uneven.slice(0, 2))), /^[0-9a-f]{64}$/);
});

test('warm-ups: never counted, never touched here, and a change in main is only reported', () => {
  const was = [warm(40), warm(60, 5), s(80), s(80), s(80)];
  const there = [warm(10), ...times(3, s(30))];
  assert.equal(change(was, there, [warm(40), ...was.slice(2)]).kind, 'unchanged');
  assert.equal(change(was, there, was, [warm(10), warm(15), ...times(3, s(30))]).kind, 'unchanged');
  const more = change(was, there, [...was, s(80)]);
  assert.deepEqual([more.kind === 'propose' && [more.from, more.to], after(more)], [[3, 4], [['warmup', 10, 10], ...times(4, s(30)).map((x) => [x.type, x.weightKg, x.reps])]]);
  assert.deepEqual(after(change(was, there, was.slice(0, 4))), [['warmup', 10, 10], ['normal', 30, 8], ['normal', 30, 8]]);
  const late = [...times(3, s(30)), warm(10)];
  assert.match(String(after(change(was, late, was.slice(0, 4)))), /warm-up set comes after your last working set/);
  assert.deepEqual(after(change(was, late, [...was, s(80)])), [...times(3, s(30)), warm(10), s(30)].map((x) => [x.type, x.weightKg, x.reps]), 'the new set goes to the end');
  const rows = link([[ex('barbell', was), ex('dumbbell', there)]]);
  assert.deepEqual(run([ex('barbell', was.slice(1))], [ex('dumbbell', there)], {}, rows).notices, ['barbell: warm-up sets changed in main. Not copied.']);
});

test('drop sets and failure sets always need the lifter when main changes', () => {
  for (const type of ['dropset', 'failure'] as const) {
    const odd = s(40, 12, { type });
    const was = times(3, s(80));
    assert.match(String(after(change(was, times(3, s(30)), [...was, odd]))), /drop set or a failure set/);
    assert.match(String(after(change([...was, odd], [...times(3, s(30)), odd], [...was, s(80), odd]))), /drop set or a failure set/);
    assert.match(String(after(change(was, [...times(3, s(30)), odd], [...was, s(80)]))), /drop set or a failure set/, 'here only');
    assert.equal(change([...was, odd], [...times(3, s(30)), odd], [...was, odd]).kind, 'unchanged');
    assert.equal(change(was, times(3, s(30)), [...was, odd], undefined, { r0: 'home' }).kind, 'keep_home');
  }
});

test('a weight for an exercise that takes none is refused before anything is sent', () => {
  const swap = (weightKg: number | null) => draftTarget(routine('main', [bench(3)]), new Map([['barbell', 'weight_reps']]),
    [{ index: 0, template: { id: 'push-up', title: 'Push Up', type: 'reps_only', equipment: 'none', muscle: 'chest', isCustom: false }, weightKg }]);
  assert.deepEqual(swap(30), { ok: false, problems: ['Push Up doesn’t take a weight in Hevy. Leave it empty.'] });
  assert.equal(swap(null).ok, true);
});

test('the last guard before a write refuses anything but working sets at the end', () => {
  const there = routine('home', [ex('dumbbell', [warm(10), ...times(3, s(30))])]);
  const plan = (sets: RoutineSet[]) => ({ rows: [{ rowId: 'r0', sourceTitle: '', targetTitle: '', swapped: true, sourceIndex: 0, targetIndex: 0, outcome: { kind: 'propose' as const, from: 3, to: 4, sets } }], blockers: [], notices: [] });
  const ok = [warm(10), ...times(4, s(30))];
  assert.deepEqual(plannedTarget(there, plan(ok))[0]!.sets, ok);
  for (const bad of [times(4, s(30)), [warm(12), ...times(4, s(30))], [...ok.slice(0, 3), s(32), s(30)], [...ok, warm(5)], [warm(10)], [warm(10), s(30, 9), s(30), s(30)]]) {
    assert.throws(() => plannedTarget(there, plan(bad)), /Refusing to change/);
  }
});

// What the version that was live before this one (a34a6a5) kept for a link, read from its database in a test run.
const STORED = '[{"rowId":"r0","swapped":true,"sourceType":"weight_reps","targetType":"weight_reps","source":{"templateId":"BB-BENCH","title":"Bench Press (Barbell)","supersetId":null,"restSeconds":120,"notes":["Pause on the chest"],"sets":[{"type":"normal","weightKg":80,"reps":null,"repRange":{"start":8,"end":12},"distanceMeters":null,"durationSeconds":null,"customMetric":null},{"type":"normal","weightKg":80,"reps":null,"repRange":{"start":8,"end":12},"distanceMeters":null,"durationSeconds":null,"customMetric":null},{"type":"normal","weightKg":80,"reps":null,"repRange":{"start":8,"end":12},"distanceMeters":null,"durationSeconds":null,"customMetric":null}]},"target":{"templateId":"DB-BENCH","title":"Bench Press (Dumbbell)","supersetId":null,"restSeconds":120,"notes":[],"sets":[{"type":"normal","weightKg":12,"reps":null,"repRange":{"start":8,"end":12},"distanceMeters":null,"durationSeconds":null,"customMetric":null},{"type":"normal","weightKg":12,"reps":null,"repRange":{"start":8,"end":12},"distanceMeters":null,"durationSeconds":null,"customMetric":null},{"type":"normal","weightKg":12,"reps":null,"repRange":{"start":8,"end":12},"distanceMeters":null,"durationSeconds":null,"customMetric":null}]}},{"rowId":"r1","swapped":false,"sourceType":"weight_reps","targetType":"weight_reps","source":{"templateId":"OHP","title":"Overhead Press (Barbell)","supersetId":0,"restSeconds":90,"notes":[],"sets":[{"type":"warmup","weightKg":20,"reps":10,"repRange":null,"distanceMeters":null,"durationSeconds":null,"customMetric":null},{"type":"normal","weightKg":40,"reps":8,"repRange":null,"distanceMeters":null,"durationSeconds":null,"customMetric":null},{"type":"normal","weightKg":42.5,"reps":5,"repRange":null,"distanceMeters":null,"durationSeconds":null,"customMetric":null}]},"target":{"templateId":"OHP","title":"Overhead Press (Barbell)","supersetId":0,"restSeconds":90,"notes":[],"sets":[{"type":"warmup","weightKg":20,"reps":10,"repRange":null,"distanceMeters":null,"durationSeconds":null,"customMetric":null},{"type":"normal","weightKg":40,"reps":8,"repRange":null,"distanceMeters":null,"durationSeconds":null,"customMetric":null},{"type":"normal","weightKg":42.5,"reps":5,"repRange":null,"distanceMeters":null,"durationSeconds":null,"customMetric":null}]}}]';
test('a link stored by the earlier version is read as before', () => {
  const stored = JSON.parse(STORED) as LinkRow[];
  const [sources, targets] = [stored.map((r) => r.source), stored.map((r) => r.target)];
  const same = run(sources, targets, {}, stored);
  assert.deepEqual([same.rows.map((r) => r.outcome.kind), same.notices, same.blockers], [['unchanged', 'unchanged'], [], []]);
  const more = { ...sources[0]!, sets: [...sources[0]!.sets, sources[0]!.sets[0]!] };
  const plan = run([more, sources[1]!], targets, {}, stored);
  assert.deepEqual(plan.rows[0]!.outcome, { kind: 'propose', from: 3, to: 4, sets: times(4, s(12, null, { repRange: { start: 8, end: 12 } })) });
  assert.deepEqual(plannedTarget(routine('home', targets), plan)[1], targets[1], 'its warm-up stays where it is');
  const press = { ...sources[1]!, sets: [...sources[1]!.sets, s(45, 3)] };
  const heavier = run([sources[0]!, press], targets, {}, stored);
  assert.deepEqual(plannedTarget(routine('home', targets), heavier), [targets[0], { ...targets[1]!, sets: [...targets[1]!.sets, s(45, 3)] }], 'not swapped, 40 and 42.5 kg');
});
