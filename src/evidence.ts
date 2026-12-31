import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { HevyError } from './hevy/client.ts';
import type { Exchange } from './hevy/client.ts';

/** Field names and types only. No values, so routine contents, names and IDs never reach the log. */
export function shape(v: unknown): unknown {
  if (v === null) return 'null';
  if (Array.isArray(v)) {
    const kinds = new Map(v.map((x) => { const s = shape(x); return [JSON.stringify(s), s] as const; }));
    return { list: v.length, of: [...kinds.values()] };
  }
  if (typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]));
  return typeof v;
}

export type Recorder = (event: string, data: Record<string, unknown>) => void;

export function recorder(dir: string | null, fixture: boolean): Recorder {
  if (!dir) return () => {};
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${fixture ? 'fixture' : 'live'}-${new Date().toISOString().slice(0, 10)}.jsonl`);
  return (event, data) =>
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), source: fixture ? 'FIXTURE' : 'hevy', event, ...data })}\n`);
}

/** Why a sign-in or renewal failed. Those answers hold no routine, and tokens are already gone. */
export const refusal = (e: unknown) =>
  e instanceof HevyError ? { kind: e.kind, status: e.status, ...(e.said ? { said: e.said } : {}) } : { kind: 'error', status: null };

export const recordExchange = (rec: Recorder) => ({ body, ...e }: Exchange) =>
  rec('request', { ...e, ...(body === undefined ? {} : { shape: shape(body) }) });
