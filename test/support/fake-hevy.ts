/**
 * SIMULATED Hevy. Built from the public OpenAPI file and OAuth guide as read on 2026-12-30, then
 * corrected where a real account answered differently (docs/HEVY_CONTRACT.md lists where).
 * Passing against this proves Mort's logic, never that the real service behaves the same way.
 */
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

interface Set_ { type: string; weight_kg: number | null; reps: number | null; rep_range: unknown; distance_meters: number | null; duration_seconds: number | null; custom_metric: number | null }
export interface FakeExercise { exercise_template_id: string; superset_id: number | null; rest_seconds: number | null; notes: string[]; sets: Set_[] }
export interface FakeRoutine { id: string; owner: string; title: string; folder_id: number | null; updated_at: string; hiddenNotes: string | null; exercises: FakeExercise[]; /** Fields to answer with instead, to imitate data Mort can't read. */ raw?: Record<string, unknown> }

const template = (id: string, title: string, muscle: string, equipment: string, type = 'weight_reps') =>
  ({ id, title, type, primary_muscle_group: muscle, equipment, secondary_muscle_groups: [], is_custom: false, thumbnail_url: null });

export const TEMPLATES = [
  template('BB-BENCH', 'Bench Press (Barbell)', 'chest', 'barbell'),
  template('FLOOR', 'Floor Press (Kettlebell)', 'chest', 'kettlebell'),
  template('FLY', 'Chest Fly (Dumbbell)', 'chest', 'dumbbell'),
  template('BAND-PRESS', 'Chest Press (Band)', 'chest', 'resistance_band'),
  template('INCLINE-BB', 'Incline Bench Press (Barbell)', 'chest', 'barbell'),
  template('INCLINE-DB', 'Incline Bench Press (Dumbbell)', 'chest', 'dumbbell'),
  template('DB-BENCH', 'Bench Press (Dumbbell)', 'chest', 'dumbbell'),
  template('RING-PUSHUP', 'Ring Push Up', 'chest', 'suspension', 'bodyweight_reps'),
  template('MACHINE-PRESS', 'Chest Press (Machine)', 'chest', 'machine'),
  template('PLATE-PRESS', 'Svend Press', 'chest', 'plate'),
  template('OHP', 'Overhead Press (Barbell)', 'shoulders', 'barbell'),
  template('PUSHUP', 'Push Up', 'chest', 'none', 'reps_only'),
  template('CHEST-HOLD', 'Bench Press Hold', 'chest', 'machine', 'duration'),
  template('PLANK', 'Plank', 'abdominals', 'none', 'duration'),
  template('GOBLET', 'Goblet Squat (Kettlebell)', 'quadriceps', 'kettlebell'),
  template('GOBLET-DB', 'Goblet Squat (Dumbbell)', 'quadriceps', 'dumbbell'),
  template('SQUAT', 'Squat (Barbell)', 'quadriceps', 'barbell'),
  template('RING-ROW', 'Ring Row', 'upper_back', 'suspension', 'bodyweight_reps'),
  template('DB-ROW', 'Dumbbell Row', 'upper_back', 'dumbbell'),
  template('CURL', 'Bicep Curl (Dumbbell)', 'biceps', 'dumbbell'),
  template('BAND-CURL', 'Bicep Curl (Band)', 'biceps', 'resistance_band'),
  template('ABWHEEL', 'Ab Wheel', 'abdominals', 'other', 'reps_only'),
  template('CRUNCH', 'Crunch (Weighted)', 'abdominals', 'plate'),
  template('LONG', 'Single Arm Half Kneeling Landmine Press with Slow Eccentric and Pause at the Top', 'shoulders', 'other'),
  ...Array.from({ length: 205 }, (_, i) => template(`T${i}`, `Filler Exercise ${i}`, 'other', 'other')),
  template('LAST', 'Zercher Squat (Barbell)', 'quadriceps', 'barbell'),
];

export const set = (weight_kg: number | null, reps: number | null = 8, extra: Partial<Set_> = {}): Set_ => ({
  type: 'normal', weight_kg, reps, rep_range: null, distance_meters: null, duration_seconds: null, custom_metric: null, ...extra,
});
export const exercise = (id: string, sets: Set_[], extra: Partial<FakeExercise> = {}): FakeExercise => ({
  exercise_template_id: id, superset_id: null, rest_seconds: 90, notes: [], sets, ...extra,
});

/** A refusal with a body. It gets the access token, to imitate a service that repeats it. */
interface Refusal { status: number; body: (token: string) => unknown }
type Fault = 'status:429' | 'status:500' | 'status:400' | 'drop-before' | 'drop-after' | 'empty-body' | Refusal;

export async function startFakeHevy(port = 0) {
  const routines: FakeRoutine[] = [];
  const codes = new Map<string, string>();
  const access = new Map<string, string>();
  const refresh = new Map<string, string>();
  const faults: { method: string; fault: Fault }[] = [];
  const calls: { method: string; path: string; body: unknown }[] = [];
  const opts = { freeLimit: 4, expiresIn: 3600, extraRoutineField: false, putClearsHiddenNotes: true, user: 'user-a', tamperNextWrite: false, clientSecret: 'fixture-secret' };
  const hooks: { onEdit: (() => void) | null; duringWrite: (() => unknown) | null; refuseToken: ((form: URLSearchParams) => { status: number; body: unknown }) | null } =
    { onEdit: null, duringWrite: null, refuseToken: null };
  let clock = Date.parse('2026-12-30T08:00:00Z');
  const tick = () => new Date((clock += 1000)).toISOString();

  const out = (r: FakeRoutine) => ({
    id: r.id, title: r.title, folder_id: r.folder_id, updated_at: r.updated_at, created_at: r.updated_at,
    ...(opts.extraRoutineField ? { deload_week: true } : {}),
    exercises: r.exercises.map((e, index) => ({
      index, title: TEMPLATES.find((t) => t.id === e.exercise_template_id)?.title ?? 'Unknown', rest_seconds: e.rest_seconds,
      notes: e.notes.join('\n') || null, pinned_notes: e.notes.map((content) => ({ id: randomUUID(), content, created_at: r.updated_at })),
      exercise_template_id: e.exercise_template_id, superset_id: e.superset_id, sets: e.sets.map(({ rep_range, ...s }, i) => ({ index: i, ...s, ...(rep_range ? { rep_range } : {}) })),
    })),
    ...r.raw,
  });

  /** Rejects anything the documented request schema doesn't list, plus folder_id on PUT (reported by another client). */
  function readBody(raw: unknown, method: string): { title: string; folder_id: number | null; notes: string | null | undefined; exercises: FakeExercise[] } | null {
    const only = (o: object, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));
    const whole = (v: unknown) => v === null || Number.isInteger(v);
    const r = (raw as { routine?: Record<string, unknown> } | null)?.routine;
    if (!r || typeof r.title !== 'string' || !Array.isArray(r.exercises) || r.exercises.length === 0) return null;
    if (!only(r, method === 'POST' ? ['title', 'folder_id', 'notes', 'exercises'] : ['title', 'notes', 'exercises'])) return null;
    const exercises: FakeExercise[] = [];
    for (const e of r.exercises as Record<string, unknown>[]) {
      if (!only(e, ['exercise_template_id', 'superset_id', 'rest_seconds', 'notes', 'pinned_notes', 'sets'])) return null;
      if (!TEMPLATES.some((t) => t.id === e.exercise_template_id) || !whole(e.superset_id) || !whole(e.rest_seconds)) return null;
      const sets = e.sets as (Set_ & object)[];
      if (!Array.isArray(sets) || sets.length === 0) return null;
      for (const s of sets) {
        if (!only(s, ['type', 'weight_kg', 'reps', 'distance_meters', 'duration_seconds', 'custom_metric', 'rep_range'])) return null;
        // No set field is listed as required, so a missing one is fine.
        if (![s.reps, s.distance_meters, s.duration_seconds].every((v) => whole(v ?? null))) return null;
      }
      const notes = ((e.pinned_notes ?? []) as { content: string }[]).map((n) => n.content);
      exercises.push({ exercise_template_id: e.exercise_template_id as string, superset_id: e.superset_id as number | null, rest_seconds: e.rest_seconds as number | null, notes, sets: sets.map((s) => ({ ...set(null, null), ...structuredClone(s) })) });
    }
    return { title: r.title, folder_id: (r.folder_id as number | null | undefined) ?? null, notes: r.notes as string | null | undefined, exercises };
  }

  /**
   * PUT refuses a null `rep_range`, though the spec allows it. That is reported for `rep_range` only;
   * refusing every null set field here makes sure Mort sends none.
   */
  const nullInSets = (raw: unknown): string | null => {
    const exercises = (raw as { routine?: { exercises?: { sets?: Record<string, unknown>[] }[] } } | null)?.routine?.exercises ?? [];
    const field = exercises.flatMap((e) => e.sets ?? []).flatMap((s) => Object.keys(s).filter((k) => s[k] === null))[0];
    return field === undefined ? null : `Expected ${field === 'rep_range' ? 'object' : 'number'}, received null`;
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake');
    const chunks: Buffer[] = [];
    for await (const c of req as AsyncIterable<Buffer>) chunks.push(c);
    const text = Buffer.concat(chunks).toString();
    const json = (status: number, body?: unknown) => {
      // A redirect back here, so a client that follows one shows up as a second request.
      res.writeHead(status, { 'content-type': 'application/json', ...(status >= 300 && status < 400 ? { location: req.url } : {}) });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };

    if (url.pathname === '/fixture/add-set') {
      hooks.onEdit?.();
      return json(200, { simulated: true });
    }
    if (url.pathname === '/oauth/authorize') {
      const back = new URL(url.searchParams.get('redirect_uri')!);
      back.searchParams.set('state', url.searchParams.get('state')!);
      const yes = new URL(back);
      const no = new URL(back);
      const code = randomUUID();
      codes.set(code, opts.user);
      yes.searchParams.set('code', code);
      no.searchParams.set('error', 'access_denied');
      const esc = (u: URL) => u.toString().replaceAll('&', '&amp;');
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<title>SIMULATED consent</title><body style="font:16px system-ui;padding:2rem"><h1>SIMULATED Hevy consent</h1><p><a id="allow" href="${esc(yes)}">Allow</a> · <a id="deny" href="${esc(no)}">Decline</a></p>`);
      return;
    }
    if (url.pathname === '/api/token') {
      const f = new URLSearchParams(text);
      const refusal = hooks.refuseToken?.(f);
      if (refusal) return json(refusal.status, refusal.body);
      if (f.get('client_id') !== 'fixture-client' || f.get('client_secret') !== opts.clientSecret) return json(401, { error: 'invalid_client' });
      const isCode = f.get('grant_type') === 'authorization_code';
      const from = isCode ? codes : refresh;
      const key = f.get(isCode ? 'code' : 'refresh_token') ?? '';
      const user = from.get(key);
      from.delete(key);
      if (!user) return json(400, { error: 'invalid_grant' });
      const [a, r] = [randomUUID(), randomUUID()];
      access.set(a, user);
      refresh.set(r, user);
      return json(200, { access_token: a, token_type: 'Bearer', expires_in: opts.expiresIn, refresh_token: r, ...(isCode ? { user_id: user, username: user, profile_pic: null } : {}) });
    }

    const method = req.method ?? 'GET';
    const body: unknown = text ? JSON.parse(text) : undefined;
    calls.push({ method, path: url.pathname, body });
    const owner = access.get((req.headers.authorization ?? '').replace('Bearer ', ''));
    if (!owner) return json(401, { message: 'Invalid or expired token' });
    const i = faults.findIndex((f) => f.method === method);
    const fault = i >= 0 ? faults.splice(i, 1)[0]!.fault : null;
    if (fault === 'drop-before') return void req.socket.destroy();
    if (typeof fault === 'object' && fault) return json(fault.status, fault.body(req.headers.authorization!.replace('Bearer ', '')));
    if (fault?.startsWith('status:')) return json(Number(fault.slice(7)));
    const reply = async (status: number, r: FakeRoutine) => {
      const during = hooks.duringWrite;
      hooks.duringWrite = null;
      await during?.();
      if (opts.tamperNextWrite) {
        opts.tamperNextWrite = false;
        r.exercises[0]!.sets[0]!.weight_kg = 999;
      }
      if (fault === 'drop-after') return void req.socket.destroy();
      if (fault === 'empty-body') return json(status);
      return json(status, { routine: out(r) });
    };

    const mine = routines.filter((r) => r.owner === owner);
    const page = Number(url.searchParams.get('page') ?? 1);
    const size = Number(url.searchParams.get('pageSize') ?? 10);
    const id = /^\/v1\/routines\/([^/]+)$/.exec(url.pathname)?.[1];
    const found = mine.find((r) => r.id === (id && decodeURIComponent(id)));

    if (method === 'GET' && url.pathname === '/v1/routines') {
      if (size > 10) return json(400);
      return json(200, { page, page_count: Math.max(1, Math.ceil(mine.length / size)), routines: mine.slice((page - 1) * size, page * size).map(out) });
    }
    if (method === 'GET' && url.pathname === '/v1/exercise_templates') {
      if (size > 100) return json(400);
      return json(200, { page, page_count: Math.ceil(TEMPLATES.length / size), exercise_templates: TEMPLATES.slice((page - 1) * size, page * size) });
    }
    if (method === 'GET' && id) return found ? json(200, { routine: out(found) }) : json(404, { error: 'Routine not found' });
    if (method === 'POST' && url.pathname === '/v1/routines') {
      const b = readBody(body, method);
      if (!b) return json(400, { error: 'Invalid request body' });
      if (mine.length >= opts.freeLimit) return json(403, { error: 'routine-limit-exceeded', message: 'Free accounts are limited to 4 routines.' });
      const r: FakeRoutine = { id: randomUUID(), owner, title: b.title, folder_id: b.folder_id, updated_at: tick(), hiddenNotes: b.notes ?? null, exercises: b.exercises };
      routines.push(r);
      return reply(201, r);
    }
    if (method === 'PUT' && id) {
      if (!found) return json(404, { error: 'Routine doesn\'t exist or doesn\'t belong to the user' });
      const refused = nullInSets(body);
      if (refused) return json(400, { error: refused });
      const b = readBody(body, method);
      if (!b) return json(400, { error: 'Invalid request body' });
      Object.assign(found, { title: b.title, exercises: b.exercises, updated_at: tick() });
      if (b.notes !== undefined) found.hiddenNotes = b.notes;
      else if (opts.putClearsHiddenNotes) found.hiddenNotes = null;
      return reply(200, found);
    }
    json(404, { error: 'Not found' });
  });
  await new Promise<void>((r) => server.listen(port, 'localhost', r));

  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    opts, routines, faults, calls,
    /** Runs once, after the next write is stored and before its answer is sent. */
    set duringWrite(fn: () => unknown) {
      hooks.duringWrite = fn;
    },
    /** Answers every token request with a refusal built from the form it received. */
    set refuseToken(fn: ((form: URLSearchParams) => { status: number; body: unknown }) | null) {
      hooks.refuseToken = fn;
    },
    set onEdit(fn: () => void) {
      hooks.onEdit = fn;
    },
    add(owner: string, title: string, exercises: FakeExercise[], extra: Partial<FakeRoutine> = {}): FakeRoutine {
      const r: FakeRoutine = { id: randomUUID(), owner, title, folder_id: null, updated_at: tick(), hiddenNotes: null, exercises, ...extra };
      routines.push(r);
      return r;
    },
    /** Stands in for the lifter editing the routine in the Hevy app. */
    edit(r: FakeRoutine, change: (r: FakeRoutine) => void) {
      change(r);
      r.updated_at = tick();
    },
    issued: () => [...access.keys(), ...refresh.keys()],
    writes: () => calls.filter((c) => c.method !== 'GET'),
    expireAccess: () => access.clear(),
    revoke() {
      access.clear();
      refresh.clear();
    },
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
/** A second host that only redirects, as www.hevy.com does to hevy.com (308, seen on 2026-12-30). */
export async function startOldHost(target: string, port = 0) {
  const server = createServer((req, res) => {
    res.writeHead(308, { location: target + (req.url ?? '/') });
    res.end();
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

export type FakeHevy = Awaited<ReturnType<typeof startFakeHevy>>;

export const pushDay = (): FakeExercise[] => [
  exercise('BB-BENCH', [set(80), set(80), set(80)], { notes: ['Pause on the chest'], rest_seconds: 120 }),
  exercise('OHP', [set(20, 10, { type: 'warmup' }), set(40, null, { rep_range: { start: 6, end: 10 } }), set(42.5, 5)], { notes: ['Brace', 'No leg drive'], superset_id: 0 }),
];

const three = (kg: number | null, reps: number) => [set(kg, reps), set(kg, reps), set(kg, reps)];
/** The routine in the design preview. */
export const fullBody = (): FakeExercise[] => [
  exercise('BB-BENCH', three(40, 8)), exercise('GOBLET', three(16, 10)), exercise('RING-ROW', three(null, 10)),
  exercise('CURL', three(10, 12)), exercise('ABWHEEL', three(null, 10)),
];
const range = (kg: number | null, start: number, end: number) => set(kg, null, { rep_range: { start, end } });
/** A realistic day: warm-ups, a heavier last set, rep ranges and two supersets. */
export const realDay = (): FakeExercise[] => [
  exercise('BB-BENCH', [set(40, 10, { type: 'warmup' }), set(60, 5, { type: 'warmup' }), set(80, 8), set(80, 8), set(82.5, 6)], { notes: ['Pause on the chest'], rest_seconds: 150 }),
  exercise('OHP', [set(20, 10, { type: 'warmup' }), range(40, 6, 10), range(40, 6, 10), range(40, 6, 10)], { superset_id: 0 }),
  exercise('DB-ROW', [set(15, 12, { type: 'warmup' }), set(30, 10), set(30, 10), set(32.5, 8)], { superset_id: 0 }),
  exercise('SQUAT', [set(60, 8, { type: 'warmup' }), set(100, 5), set(100, 5), set(105, 3)], { rest_seconds: 180 }),
  exercise('CURL', [range(12.5, 8, 12), range(12.5, 8, 12), range(12.5, 8, 12)], { superset_id: 1, rest_seconds: 60 }),
  exercise('ABWHEEL', three(null, 10), { superset_id: 1, rest_seconds: 60 }),
];
