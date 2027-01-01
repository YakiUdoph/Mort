// FIXTURE TEST. Runs the real note tool against a SIMULATED Hevy.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { Browser, startApp } from './support/browser.ts';
import { pushDay } from './support/fake-hevy.ts';

test('the note tool: says to look for the note and not type it in, sends it once, then leaves it out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mort-probe-'));
  const t = await startApp(join(dir, 'mort.sqlite'));
  try {
    const main = t.hevy.add('user-a', 'Push', pushDay());
    const b = new Browser(t.cfg.baseUrl);
    await b.connect();
    const review = await b.submit(await b.get(`/setup/${main.id}?gym=Home&row=0&q=dumbbell`), /^\/setup\//, { template: 'DB-BENCH', weight: '12' });
    await b.submit(review, /apply$/);
    t.hevy.calls.length = 0;

    // The tool always calls the real address. This sends it to the simulated one and refuses anything else.
    const reroute = `const real = fetch; globalThis.fetch = (u, o) => {
      if (!String(u).startsWith('https://api.hevyapp.com/')) throw new Error('not simulated');
      return real(String(u).replace('https://api.hevyapp.com', '${t.hevy.url}'), o);
    };`;
    const probe = async (...args: string[]) => (await promisify(execFile)(process.execPath, [
      '--import', `data:text/javascript,${encodeURIComponent(reroute)}`, 'tools/probe-notes.ts', ...args,
    ], {
      env: {
        ...process.env, HEVY_CLIENT_ID: 'fixture-client', HEVY_CLIENT_SECRET: 'fixture-secret',
        HEVY_REDIRECT_URI: t.cfg.oauth.redirectUri, MORT_BASE_URL: t.cfg.baseUrl, MORT_DB_PATH: t.cfg.dbPath, MORT_EVIDENCE_DIR: dir,
        MORT_SESSION_SECRET: t.cfg.sessionSecret.toString('base64'), MORT_STORAGE_KEY: t.cfg.storageKey.toString('base64'),
      },
    })).stdout;

    const set = await probe('set', 'Push (Home)');
    const omit = await probe('omit', 'Push (Home)');
    for (const out of [set, omit]) {
      assert.match(out, /look for "Mort probe note"\. Don't type it in yourself\./);
      assert.match(out, /notes = field not returned\. Other differences: none/);
    }
    assert.match(set, /whether Hevy shows the note Mort just sent/);
    assert.match(omit, /whether the note Mort sent earlier is still there/);
    const sent = t.hevy.writes().map((w) => (w.body as { routine: { notes?: string } }).routine);
    assert.deepEqual(sent.map((r) => ('notes' in r ? r.notes : 'left out')), ['Mort probe note', 'left out']);
    await assert.rejects(probe('set', 'Push'), /That name is not the linked copy\. Nothing was sent\./);
    assert.equal(t.hevy.writes().length, 2);
  } finally {
    await t.close();
    rmSync(dir, { recursive: true });
  }
});
