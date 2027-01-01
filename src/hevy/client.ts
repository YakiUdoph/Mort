import { ContractError, parsePage, parseRoutine, parseTemplate, unreadable, unwrapRoutine } from './parse.ts';
import { forLog, forPage } from './said.ts';
import type { CreateRoutineBody, ExerciseTemplate, Routine, RoutineList, UpdateRoutineBody } from './types.ts';

export type HevyErrorKind =
  | 'auth' | 'forbidden' | 'routine_limit' | 'not_found' | 'invalid' | 'rate_limited' | 'conflict'
  | 'server' | 'network' | 'timeout' | 'bad_response';

export class HevyError extends Error {
  override name = 'HevyError';
  readonly kind: HevyErrorKind;
  readonly status: number | null;
  /** True when a write may have reached Hevy even though we have no usable answer. */
  readonly outcomeUnknown: boolean;
  /** Hevy's own words, for the lifter's page. From a routine request it can repeat contents, so don't log it. */
  readonly said: string;
  constructor(kind: HevyErrorKind, status: number | null, outcomeUnknown = false, said = '') {
    super(`Hevy request failed: ${kind}${status ? ` (HTTP ${status})` : ''}`);
    this.kind = kind;
    this.status = status;
    this.outcomeUnknown = outcomeUnknown;
    this.said = said;
  }
}

export interface Exchange {
  method: string;
  route: string;
  status: number | null;
  ms: number;
  error?: string;
  /** Hevy's own words, already safe to log. */
  said?: string;
  body?: unknown;
}

export interface TokenSource {
  get(): Promise<string>;
  /** Called after a 401. Returns a new token, or throws if the user must reconnect. */
  renew(rejected: string): Promise<string>;
}

export interface ClientOptions {
  baseUrl: string;
  timeoutMs?: number;
  onExchange?: (e: Exchange) => void;
}

const MAX_PAGES = 100;

/** Any answer below 400 that isn't a success. Mort can't tell what happened to the request. */
export const isRedirect = (res: Response) => !res.ok && res.status < 400;

function kindFor(status: number, body: unknown): HevyErrorKind {
  const code = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  if (status === 401) return 'auth';
  if (status === 403) return code === 'routine-limit-exceeded' ? 'routine_limit' : 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server';
  return 'invalid';
}

export class HevyClient {
  #tokens: TokenSource;
  #opts: ClientOptions;

  constructor(tokens: TokenSource, opts: ClientOptions) {
    this.#tokens = tokens;
    this.#opts = opts;
  }

  /** `known` is what Mort knows about the routine beyond `body`. It is only used to keep it out of the log. */
  async #send(method: string, route: string, path: string, body?: unknown, known?: unknown): Promise<unknown> {
    const isWrite = method !== 'GET';
    let token = await this.#tokens.get();
    // A 401 is refused before processing, so one retry with a renewed token cannot duplicate a write.
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.#once(method, route, path, token, body, known);
      } catch (e) {
        if (!(e instanceof HevyError)) throw e;
        if (e.kind === 'auth' && attempt === 0) {
          token = await this.#tokens.renew(token);
          continue;
        }
        const transient = e.kind === 'network' || e.kind === 'timeout' || e.kind === 'server';
        if (!isWrite && transient && attempt === 0) {
          await new Promise((r) => setTimeout(r, 400));
          continue;
        }
        throw e;
      }
    }
  }

  async #once(method: string, route: string, path: string, token: string, body?: unknown, known?: unknown): Promise<unknown> {
    const isWrite = method !== 'GET';
    const started = performance.now();
    const report = (e: Omit<Exchange, 'method' | 'route' | 'ms'>) =>
      this.#opts.onExchange?.({ method, route, ms: Math.round(performance.now() - started), ...e });

    let res: Response;
    let text: string;
    try {
      res = await fetch(this.#opts.baseUrl + path, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // Never followed: that could send the write, or the token, somewhere else. Cloudflare can't do 'error'.
        redirect: 'manual',
        signal: AbortSignal.timeout(this.#opts.timeoutMs ?? 15_000),
      });
      text = await res.text();
    } catch (e) {
      const kind = e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network';
      report({ status: null, error: kind });
      throw new HevyError(kind, null, isWrite);
    }

    if (isRedirect(res)) {
      report({ status: res.status, error: 'network' });
      throw new HevyError('network', res.status, isWrite);
    }

    let json: unknown;
    try {
      json = text === '' ? undefined : JSON.parse(text);
    } catch {
      json = undefined;
    }
    if (!res.ok) {
      const kind = kindFor(res.status, json);
      const answer = json ?? text;
      const said = forLog(answer, [token], [body, known]);
      report({ status: res.status, error: kind, ...(said ? { said } : {}), body: json });
      throw new HevyError(kind, res.status, isWrite && (kind === 'server' || kind === 'conflict'), forPage(answer, [token]));
    }
    report({ status: res.status, body: json });
    return json;
  }

  async #all<T>(path: string, key: string, pageSize: number, parse: (v: unknown) => T): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const raw = await this.#send('GET', path, `${path}?page=${page}&pageSize=${pageSize}`);
      const { pageCount, items } = this.#read(() => parsePage(raw, key));
      out.push(...items.map((v) => this.#read(() => parse(v))));
      if (page >= pageCount) return out;
    }
    throw new HevyError('bad_response', null);
  }

  #read<T>(fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      if (e instanceof ContractError) throw new HevyError('bad_response', 200);
      throw e;
    }
  }

  /** One routine Mort can't read doesn't hide the others. */
  async listRoutines(): Promise<RoutineList> {
    const out: RoutineList = { routines: [], unreadable: [] };
    await this.#all('/v1/routines', 'routines', 10, (v) => {
      try {
        out.routines.push(parseRoutine(v));
      } catch (e) {
        if (!(e instanceof ContractError)) throw e;
        out.unreadable.push(unreadable(v, e));
      }
    });
    return out;
  }

  listTemplates(): Promise<ExerciseTemplate[]> {
    return this.#all('/v1/exercise_templates', 'exercise_templates', 100, parseTemplate);
  }

  async getRoutine(id: string, known?: unknown): Promise<Routine> {
    const raw = await this.#send('GET', '/v1/routines/{routineId}', `/v1/routines/${encodeURIComponent(id)}`, undefined, known);
    const routine = this.#read(() => parseRoutine(unwrapRoutine(raw)));
    if (routine.id !== id) throw new HevyError('bad_response', 200);
    return routine;
  }

  /** Returns the new ID when Hevy provides one. Callers must still read the routine back. */
  async createRoutine(body: CreateRoutineBody, known?: unknown): Promise<string | null> {
    const raw = unwrapRoutine(await this.#send('POST', '/v1/routines', '/v1/routines', body, known));
    const id = typeof raw === 'object' && raw !== null ? (raw as { id?: unknown }).id : undefined;
    return typeof id === 'string' && id !== '' ? id : null;
  }

  async updateRoutine(id: string, body: UpdateRoutineBody, known?: unknown): Promise<void> {
    await this.#send('PUT', '/v1/routines/{routineId}', `/v1/routines/${encodeURIComponent(id)}`, body, known);
  }
}
