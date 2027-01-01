// The test helper itself: test files run side by side, and one can take the port another was about to use.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Browser, freePort, startApp } from './support/browser.ts';

test('a port taken in the meantime makes the helper try another one, and never wait forever', { timeout: 20_000 }, async () => {
  const other = createServer();
  await new Promise<void>((r) => other.listen(0, 'localhost', r));
  const { port } = other.address() as AddressInfo;
  try {
    let picks = 0;
    const t = await startApp(':memory:', async () => (++picks === 1 ? port : freePort()));
    assert.equal(picks, 2);
    assert.notEqual(t.cfg.port, port);
    assert.equal((await new Browser(t.cfg.baseUrl).get('/')).status, 200);
    await t.close();
  } finally {
    await new Promise((r) => other.close(r));
  }
});
