// FIXTURE TESTS. Pure comparison logic on made-up routines.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare } from '../src/core/compare.ts';
import type { Choices, LinkRow } from '../src/core/compare.ts';
import { plannedTarget, updateBody } from '../src/core/payload.ts';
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
const only = (main: RoutineExercise, there: RoutineExercise, choices: Choices = {}) => run([main], [there], choices).rows[0]!.outcome;

test('main 3 to 4 proposes 4 at home', () => {
  assert.deepEqual(only(bench(4), home(3)), { kind: 'propose', from: 3, to: 4 });
});
test('main 4 to 3 proposes one fewer', () => {
  assert.deepEqual(only(bench(2), home(3)), { kind: 'propose', from: 3, to: 2 });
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
  assert.deepEqual(only(bench(4), home(5)), { kind: 'conflict', priorMain: 3, priorHome: 3, main: 4, home: 5, canUseMain: true });
  assert.deepEqual(only(bench(4), home(5), { r0: 'main' }), { kind: 'propose', from: 5, to: 4 });
  assert.equal(only(bench(4), home(5), { r0: 'home' }).kind, 'keep_home');
});
test('changed reps, mixed main sets and mixed home sets stop for review', () => {
  assert.equal(only(bench(3, s(80, 10)), home(3)).kind, 'manual');
  assert.equal(only(bench(4, s(80, 10)), home(3)).kind, 'manual');
  assert.equal(only(ex('barbell', [s(80), s(80), s(80), s(90)]), home(3)).kind, 'manual');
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
  assert.deepEqual(p.rows[0]!.outcome, { kind: 'propose', from: 3, to: 4 });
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
      { type: 'warmup', weight_kg: 20, reps: 10, distance_meters: null, duration_seconds: null, custom_metric: null, rep_range: null },
      { type: 'normal', weight_kg: 40, reps: null, distance_meters: null, duration_seconds: null, custom_metric: null, rep_range: { start: 6, end: 10 } },
    ],
  });
  assert.equal('notes' in body, false, 'notes are not sent when Hevy did not return them');
});
