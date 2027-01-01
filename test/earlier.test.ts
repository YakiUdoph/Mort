// FIXTURE TEST on Node. A preview left open by a version of Mort that worked out new sets differently.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openStore } from '../src/node.ts';
import { Browser, startApp } from './support/browser.ts';
import { exercise, set } from './support/fake-hevy.ts';

test('a preview that showed another weight for a new set is refused, not applied', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mort-earlier-'));
  const file = join(dir, 'm.sqlite');
  const t = await startApp(file);
  try {
    const b = new Browser(t.cfg.baseUrl);
    const main = t.hevy.add('user-a', 'Push', [exercise('BB-BENCH', [set(80), set(80)]), exercise('OHP', [set(40), set(40)])]);
    await b.connect();
    const review = await b.submit(await b.get(`/setup/${main.id}`), /^\/setup\//, { do: 'review', template: 'DB-BENCH', weight: '30' });
    await b.submit(review, /apply$/);
    const home = t.hevy.routines.find((r) => r.title === 'Push (Home)')!;
    t.hevy.calls.length = 0;
    t.hevy.edit(main, (r) => { r.exercises[1]!.sets.push(set(45)); });
    const page = await b.submit(await b.get('/link'), /^\/link\/check$/);
    const [, id] = /\/op\/([^/]+)\/apply/.exec(page.text)!;

    // The earlier version said "40 kg is kept" here, and stored the same preview without the mark.
    const db = new DatabaseSync(file);
    const owner = db.prepare('SELECT owner_id FROM operations WHERE id = ?').get(id!)!.owner_id as string;
    db.close();
    const store = openStore(file, t.cfg.storageKey, t.cfg.sessionSecret);
    const { change } = store.operation(owner, id!)!;
    assert.match(change.sourceFingerprint, /\+sets$/);
    const earlier = store.preview(owner, { ...change, sourceFingerprint: change.sourceFingerprint.replace('+sets', '') });
    store.close();

    const refused = await b.submit({ ...page, text: page.text.replaceAll(id!, earlier) }, /apply$/);
    assert.match(refused.text, /Nothing was saved/);
    assert.equal(t.hevy.writes().length, 0);
    await b.submit(await b.submit(refused, /^\/link\/check$/), /apply$/);
    assert.deepEqual(home.exercises[1]!.sets.map((s) => s.weight_kg), [40, 40, 45], 'and the new preview works');
  } finally {
    await t.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});
