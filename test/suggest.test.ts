// Which replacements Mort offers, in which order, and which picture they get. Simulated exercises only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cannotSwap, search, suggest } from '../src/core/suggest.ts';
import type { ExerciseTemplate, RoutineExercise, RoutineSet } from '../src/hevy/types.ts';
import { picture } from '../src/web/pictures.ts';

const t = (title: string, equipment: string | null, muscle: string | null = 'chest', type = 'weight_reps', isCustom = false): ExerciseTemplate =>
  ({ id: title, title, type, equipment, muscle, isCustom });
const set = (reps: number | null, weightKg: number | null = 40, type = 'normal'): RoutineSet =>
  ({ type, weightKg, reps, repRange: null, distanceMeters: null, durationSeconds: null, customMetric: null }) as RoutineSet;
const ex = (title: string, sets = [set(8), set(8), set(8)]): RoutineExercise =>
  ({ templateId: title, title, supersetId: null, restSeconds: null, notes: [], sets });
const titles = (list: ExerciseTemplate[]) => list.map((x) => x.title);

const BENCH = t('Bench Press (Barbell)', 'barbell');

test('suggestions: same main muscle, other equipment, counted in reps, and not in the routine', () => {
  const all = [
    BENCH,
    t('Bench Press (Dumbbell)', 'dumbbell'),
    t('Bench Press (Smith Machine)', 'machine'),
    t('Incline Bench Press (Barbell)', 'barbell'), // same equipment
    t('Bench Press Row (Dumbbell)', 'dumbbell', 'upper_back'), // other muscle
    t('Bench Press Hold', 'machine', 'chest', 'duration'), // counted in seconds
    t('Push Up', 'none', 'chest', 'reps_only'),
    t('Bench Press (Mystery)', null), // Hevy gave no equipment, so it can't be called different
  ];
  assert.deepEqual(titles(suggest(all, [ex('Bench Press (Barbell)')], 0)), ['Bench Press (Dumbbell)', 'Bench Press (Smith Machine)', 'Push Up']);
  assert.deepEqual(titles(suggest(all, [ex('Bench Press (Barbell)'), ex('Bench Press (Dumbbell)')], 0)), ['Bench Press (Smith Machine)', 'Push Up'], 'not one that is there already');
});

test('suggestions: closest names first, six at most, and always in the same order', () => {
  const all = [
    BENCH, t('Cable Crossover', 'machine'), t('Svend Press', 'plate'), t('Push Up', 'none'), t('Chest Fly (Dumbbell)', 'dumbbell'),
    t('Bench Press (Dumbbell)', 'dumbbell'), t('Incline Bench Press (Dumbbell)', 'dumbbell'), t('Floor Press (Kettlebell)', 'kettlebell'), t('Ring Dip', 'suspension'),
  ];
  const want = ['Bench Press (Dumbbell)', 'Incline Bench Press (Dumbbell)', 'Svend Press', 'Floor Press (Kettlebell)', 'Push Up', 'Ring Dip'];
  assert.deepEqual(titles(suggest(all, [ex(BENCH.title)], 0)), want);
  assert.deepEqual(titles(suggest(all.toReversed(), [ex(BENCH.title)], 0)), want, 'whatever order Hevy sends them in');
});

test('suggestions: a custom exercise works like any other, and nothing is guessed without a muscle', () => {
  const mine = t('Garage Bench', 'dumbbell', 'chest', 'weight_reps', true);
  assert.deepEqual(titles(suggest([BENCH, mine], [ex(BENCH.title)], 0)), ['Garage Bench']);
  assert.deepEqual(titles(suggest([BENCH, mine], [ex('Garage Bench')], 0)), ['Bench Press (Barbell)']);
  assert.deepEqual(suggest([t('Odd one', 'barbell', null), t('Odd two', 'dumbbell', null)], [ex('Odd one')], 0), []);
  assert.deepEqual(suggest([BENCH], [ex('Not in the list')], 0), []);
  assert.deepEqual(suggest([BENCH], [], 0), []);
});

test('search: every word has to match, closest first, and only exercises counted in reps', () => {
  const all = [t('Incline Bench Press (Barbell)', 'barbell'), t('Bench Press Hold', 'machine', 'chest', 'duration'), t('Bench Press (Barbell)', 'barbell'), t('Bench Dip', 'none', 'triceps', 'reps_only'), t('Bench Press', 'barbell')];
  assert.deepEqual(titles(search(all, 'bench press')), ['Bench Press', 'Bench Press (Barbell)', 'Incline Bench Press (Barbell)']);
  assert.deepEqual(titles(search(all, '  PRESS   incline ')), ['Incline Bench Press (Barbell)'], 'in any order, in any case');
  assert.deepEqual(titles(search(all, 'dip')), ['Bench Dip']);
  assert.deepEqual(search(all, 'zzz'), []);
  assert.doesNotThrow(() => search(all, '(.*['));
});

test('an exercise that can\'t be swapped is named as such', () => {
  assert.equal(cannotSwap(ex('a'), 'weight_reps'), null);
  assert.equal(cannotSwap(ex('a', [set(10, 20, 'warmup'), set(8), set(6, 42.5)]), 'weight_reps'), null, 'warm-ups and uneven sets are fine');
  for (const type of ['dropset', 'failure']) assert.equal(cannotSwap(ex('a', [set(8), set(8, 20, type)]), 'weight_reps'), 'special');
  assert.equal(cannotSwap(ex('a', [set(10, 20, 'warmup')]), 'weight_reps'), 'no_sets');
  assert.equal(cannotSwap(ex('a', [{ ...set(8), durationSeconds: 30 }]), 'weight_reps'), 'not_reps');
  assert.equal(cannotSwap(ex('a'), 'duration'), 'not_reps');
  assert.equal(cannotSwap(ex('a'), undefined), 'not_reps');
});

test('pictures: one for each equipment type Hevy documents, and a wheel for the rest', () => {
  const want = { none: 'mat', barbell: 'barbell', dumbbell: 'pair', kettlebell: 'kettlebell', machine: 'machine', plate: 'plate', resistance_band: 'band', suspension: 'rings', other: 'wheel' };
  for (const [equipment, name] of Object.entries(want)) assert.equal(picture(equipment), `/img/${name}.webp`);
  for (const odd of ['sandbag', '', null, undefined, '../x', 'constructor']) assert.equal(picture(odd), '/img/wheel.webp');
});
