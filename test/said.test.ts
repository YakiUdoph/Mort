// What Hevy's error text may show and log. No network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { forLog, forPage } from '../src/hevy/said.ts';

const sent = {
  routine: {
    title: 'Reps & Rest Day', folder_id: 31,
    exercises: [{ exercise_template_id: '79D0BB3A', rest_seconds: 95, pinned_notes: [{ content: 'Keep elbows tucked 💪💪, café pace' }], sets: [{ type: 'normal', weight_kg: 82.5, reps: 1 }] }],
  },
};

test('the log keeps what explains the refusal: field names, positions, set types and limits', () => {
  for (const text of [
    'routine.exercises[1].sets[1].reps must be an integer',
    'routine.exercises.1.sets.1.weight_kg: expected number, received string',
    "Unrecognized key(s) in object: 'folder_id'",
    '"type" must be one of normal, warmup, failure, dropset',
    "Routine doesn't exist or doesn't belong to the user",
    'At most 10000 characters allowed',
  ]) assert.equal(forLog({ error: text }, [], sent), text);
});

test('the log drops routine contents, whole, shortened or quoted', () => {
  const cases: [string, string][] = [
    ['content "Keep elbows tucked 💪💪, café pace" is invalid', 'content [removed] is invalid'],
    ['content Keep elb... tucked is invalid', 'content [removed] elb... [removed] is invalid'],
    ['82.5 is not allowed, nor 82,5 or 95', '[removed] is not allowed, nor [removed] or [removed]'],
    ['template 79d0bb3a not found', 'template [removed] not found'],
    ['bad emoji 💪💪 here', 'bad emoji [removed] here'],
    ['Exercise “Zercher Squat” is not available', 'Exercise [removed] is not available'],
  ];
  for (const [text, want] of cases) assert.equal(forLog({ error: text }, [], sent), want);
});

test('tokens go from both the page and the log, known or not, and before the cut', () => {
  const known = 'abc-def';
  const unknown = '3f1c9a52-7a0e-4f0e-9d7c-0a1b2c3d4e5f';
  const text = `${'x '.repeat(97)}${known} ${unknown}`;
  for (const out of [forPage({ error: text }, [known]), forLog({ error: text }, [known], sent)]) {
    assert.ok(out.length <= 200);
    assert.doesNotMatch(out, /abc|3f1c/);
  }
  assert.equal(forPage({ error: `id ${unknown} is wrong` }, []), 'id [removed] is wrong');
});

test('error text is read from the shapes a service might use', () => {
  assert.equal(forPage({ error: 'a', message: 'b' }, []), 'a: b');
  assert.equal(forPage({ message: 'b' }, []), 'b');
  assert.equal(forPage('plain\n text', []), 'plain text');
  assert.equal(forPage({ issues: ['x'] }, []), '{"issues":["x"]}');
  for (const none of ['', undefined, {}, [], '<!doctype html><p>Bad gateway']) assert.equal(forPage(none, []), '');
});

test('README, package.json and the lock file ask for the same Node version', () => {
  const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const readme = /You need Node (\d+) or newer/.exec(read('README.md'))?.[1];
  assert.ok(readme);
  assert.equal((JSON.parse(read('package.json')) as { engines: { node: string } }).engines.node, `>=${readme}`);
  const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, { engines?: { node: string } }> };
  assert.equal(lock.packages['']?.engines?.node, `>=${readme}`);
});
