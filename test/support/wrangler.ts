/** Starts the real `wrangler dev`, which runs the Worker in Cloudflare's own runtime on this computer. */
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freePort } from './browser.ts';

export interface Wrangler {
  url: string;
  port: number;
  /** Everything printed so far, except Wrangler's own request lines. */
  output(): string;
  /** Like a crash: nothing gets to finish. */
  kill(): Promise<void>;
}

function killTree(child: ChildProcess) {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else process.kill(-child.pid, 'SIGKILL');
}

export async function startWrangler(opts: {
  main: string; secrets: Record<string, string>; persistTo: string; port?: number; vars?: Record<string, string>; args?: string[];
}): Promise<Wrangler> {
  const port = opts.port ?? await freePort();
  const url = `http://localhost:${port}`;
  const dir = mkdtempSync(join(tmpdir(), 'mort-wrangler-'));
  // Naming a file here also stops Wrangler from opening this folder's real .env.
  const envFile = join(dir, 'test.env');
  writeFileSync(envFile, Object.entries(opts.secrets).map(([k, v]) => `${k}=${v}\n`).join(''));
  const vars = opts.vars ?? { MORT_BASE_URL: url, HEVY_REDIRECT_URI: `${url}/auth/hevy/callback` };
  const child = spawn(process.execPath, [
    'node_modules/wrangler/bin/wrangler.js', 'dev', opts.main, '--config', 'wrangler.jsonc', '--env-file', envFile,
    '--ip', 'localhost', '--port', String(port), '--inspector-port', String(await freePort()),
    '--persist-to', opts.persistTo, '--show-interactive-dev-session=false', ...(opts.args ?? []),
    ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]),
  ], {
    stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', CI: '1', NO_COLOR: '1' },
  });
  let out = '';
  for (const s of [child.stdout as Socket, child.stderr as Socket]) s.setEncoding('utf8').on('data', (d: string) => { out += d; }).unref();
  // Otherwise a finished test file would wait for Wrangler forever, and never reach the hook that stops it.
  child.unref();
  const gone = new Promise<void>((done) => child.once('exit', () => done()));
  const onExit = () => killTree(child);
  process.once('exit', onExit);
  const kill = async () => {
    process.off('exit', onExit);
    child.ref();
    killTree(child);
    await gone;
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  };
  const until = Date.now() + 60_000;
  while (!/Ready on/.test(out)) {
    if (child.exitCode !== null || Date.now() > until) {
      await kill();
      throw new Error(`wrangler dev didn't start:\n${out}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { url, port, kill, output: () => out.split('\n').filter((l) => !l.startsWith('[wrangler')).join('\n') };
}
