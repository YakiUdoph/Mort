// Field names and types are those seen from a real account on 2027-01-01. The values are made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updateBody } from '../src/core/payload.ts';
import { parseRoutine } from '../src/hevy/parse.ts';

const plain = { index: 0, type: 'normal', weight_kg: 50, reps: 8, distance_meters: null, duration_seconds: null, custom_metric: null };
const ranged = { ...plain, reps: null, rep_range: { start: 8, end: 12 } };
const live = (...sets: object[]) => ({
  id: 'r1', title: 'Example', folder_id: 1, updated_at: '2027-01-01T00:00:00Z', created_at: '2027-01-01T00:00:00Z',
  exercises: [{
    index: 0, title: 'Bench Press (Barbell)', rest_seconds: 90, notes: 'One', superset_id: null, exercise_template_id: 'T1',
    pinned_notes: [{ id: 'n1', content: 'One', created_at: '2027-01-01T00:00:00Z' }], sets,
  }],
});
const without = (o: object, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

test('a real answer is read in full: no rep_range means no range, and reps is null beside a range', () => {
  const r = parseRoutine(live(plain, ranged));
  assert.deepEqual(r.fidelity, []);
  assert.deepEqual(r.exercises[0]!.sets.map((s) => [s.reps, s.repRange]), [[8, null], [null, { start: 8, end: 12 }]]);
});

test('any other missing set field still blocks the rewrite, with or without a range', () => {
  for (const field of ['weight_kg', 'reps', 'distance_meters', 'duration_seconds', 'custom_metric']) {
    for (const s of [plain, ranged]) {
      assert.deepEqual(parseRoutine(live(without(s, field))).fidelity, [`A set is missing the field ${field}`]);
    }
  }
  for (const field of ['superset_id', 'rest_seconds']) {
    const r = live(plain);
    assert.deepEqual(parseRoutine({ ...r, exercises: [without(r.exercises[0]!, field)] }).fidelity, [`An exercise is missing the field ${field}`]);
  }
});

test('an update leaves out empty set fields but keeps a zero', () => {
  const r = parseRoutine(live({ ...plain, weight_kg: 0 }, ranged));
  assert.deepEqual(updateBody(r, r.exercises).routine.exercises[0]!.sets, [
    { type: 'normal', weight_kg: 0, reps: 8 },
    { type: 'normal', weight_kg: 50, rep_range: { start: 8, end: 12 } },
  ]);
});
