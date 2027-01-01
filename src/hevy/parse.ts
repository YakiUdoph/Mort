import { SET_TYPES } from './types.ts';
import type { ExerciseTemplate, RepRange, Routine, RoutineExercise, RoutineSet, SetType, UnreadableRoutine } from './types.ts';

/**
 * Hevy's PUT replaces a routine. Anything we cannot read back, or do not recognise,
 * could be lost by a rewrite, so the parser records it in `fidelity` and the caller
 * refuses to write that routine.
 */
export class ContractError extends Error {
  override name = 'ContractError';
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const obj = (v: unknown, at: string): Obj => {
  if (!isObj(v)) throw new ContractError(`${at}: expected an object`);
  return v;
};
const arr = (v: unknown, at: string): unknown[] => {
  if (!Array.isArray(v)) throw new ContractError(`${at}: expected a list`);
  return v;
};
const str = (v: unknown, at: string): string => {
  if (typeof v !== 'string') throw new ContractError(`${at}: expected text`);
  return v;
};
const numOrNull = (v: unknown, at: string): number | null => {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ContractError(`${at}: expected a number or null`);
  return v;
};

const ROUTINE_KEYS = ['id', 'title', 'folder_id', 'updated_at', 'created_at', 'exercises', 'notes'];
const EXERCISE_KEYS = [
  'index', 'title', 'rest_seconds', 'notes', 'pinned_notes', 'exercise_template_id', 'superset_id', 'sets',
];
const SET_KEYS = [
  'index', 'type', 'weight_kg', 'reps', 'rep_range', 'distance_meters', 'duration_seconds', 'custom_metric',
];
const EXERCISE_REQUIRED = ['rest_seconds', 'superset_id'];
// Hevy leaves `rep_range` out of a set without one. It sends every other empty set field as null.
const SET_REQUIRED = ['weight_kg', 'reps', 'distance_meters', 'duration_seconds', 'custom_metric'];

function audit(o: Obj, known: string[], required: string[], at: string, out: Set<string>) {
  for (const k of Object.keys(o)) if (!known.includes(k)) out.add(`${at} has a field Mort does not know: ${k}`);
  for (const k of required) if (!(k in o)) out.add(`${at} is missing the field ${k}`);
}

function parseRepRange(v: unknown, at: string, fidelity: Set<string>): RepRange | null {
  if (v === null || v === undefined) return null;
  const o = obj(v, at);
  audit(o, ['start', 'end'], [], 'A rep range', fidelity);
  const start = numOrNull(o.start, `${at}.start`);
  const end = numOrNull(o.end, `${at}.end`);
  return start === null && end === null ? null : { start, end };
}

function parseSet(v: unknown, at: string, fidelity: Set<string>): RoutineSet {
  const o = obj(v, at);
  audit(o, SET_KEYS, SET_REQUIRED, 'A set', fidelity);
  const type = str(o.type, `${at}.type`);
  if (!(SET_TYPES as readonly string[]).includes(type)) throw new ContractError(`${at}.type: unknown set type`);
  return {
    type: type as SetType,
    weightKg: numOrNull(o.weight_kg, `${at}.weight_kg`),
    reps: numOrNull(o.reps, `${at}.reps`),
    repRange: parseRepRange(o.rep_range, `${at}.rep_range`, fidelity),
    distanceMeters: numOrNull(o.distance_meters, `${at}.distance_meters`),
    durationSeconds: numOrNull(o.duration_seconds, `${at}.duration_seconds`),
    customMetric: numOrNull(o.custom_metric, `${at}.custom_metric`),
  };
}

function parseNotes(o: Obj, at: string, fidelity: Set<string>): string[] {
  if (Array.isArray(o.pinned_notes)) {
    return o.pinned_notes.map((n, i) => {
      const note = obj(n, `${at}.pinned_notes[${i}]`);
      audit(note, ['id', 'content', 'created_at'], [], 'A note', fidelity);
      return str(note.content, `${at}.pinned_notes[${i}].content`);
    });
  }
  // The deprecated `notes` string joins several notes, so it cannot be split back safely.
  if (typeof o.notes === 'string' && o.notes !== '') {
    fidelity.add('An exercise returned joined notes without the separate pinned_notes list');
    return [o.notes];
  }
  return [];
}

function byIndex(list: unknown[], at: string): Obj[] {
  const items = list.map((v, i) => obj(v, `${at}[${i}]`));
  return items.every((o) => typeof o.index === 'number')
    ? [...items].sort((a, b) => (a.index as number) - (b.index as number))
    : items;
}

function parseExercise(o: Obj, at: string, fidelity: Set<string>): RoutineExercise {
  audit(o, EXERCISE_KEYS, EXERCISE_REQUIRED, 'An exercise', fidelity);
  return {
    templateId: str(o.exercise_template_id, `${at}.exercise_template_id`),
    title: str(o.title, `${at}.title`),
    supersetId: numOrNull(o.superset_id, `${at}.superset_id`),
    restSeconds: numOrNull(o.rest_seconds, `${at}.rest_seconds`),
    notes: parseNotes(o, at, fidelity),
    sets: byIndex(arr(o.sets, `${at}.sets`), `${at}.sets`).map((s, i) => parseSet(s, `${at}.sets[${i}]`, fidelity)),
  };
}

export function parseRoutine(v: unknown): Routine {
  const o = obj(v, 'routine');
  const fidelity = new Set<string>();
  audit(o, ROUTINE_KEYS, ['folder_id'], 'The routine', fidelity);
  const exercises = byIndex(arr(o.exercises, 'routine.exercises'), 'routine.exercises').map((e, i) =>
    parseExercise(e, `routine.exercises[${i}]`, fidelity),
  );
  const routine: Routine = {
    id: str(o.id, 'routine.id'),
    title: str(o.title, 'routine.title'),
    folderId: numOrNull(o.folder_id, 'routine.folder_id'),
    updatedAt: str(o.updated_at, 'routine.updated_at'),
    exercises,
    fidelity: [],
  };
  if ('notes' in o) routine.notes = o.notes === null ? null : str(o.notes, 'routine.notes');
  routine.fidelity = [...fidelity];
  return routine;
}

/** Turns `routine.exercises[0].sets[1].type: unknown set type` into `exercise 1, set 2, type: unknown set type`. */
export function unreadable(v: unknown, e: ContractError): UnreadableRoutine {
  const text = (x: unknown) => (typeof x === 'string' && x.trim() !== '' ? x : null);
  const reason = e.message
    .replace(/^routine\./, '')
    .replace(/\b(exercise|set|pinned_note)s\[(\d+)\]/g, (_, what: string, i: string) => `${what} ${Number(i) + 1}`)
    .replaceAll('.', ', ')
    .replaceAll('_', ' ');
  return { id: isObj(v) ? text(v.id) : null, title: isObj(v) ? text(v.title) : null, reason };
}

/** The spec documents `{routine: {...}}`. Bare objects and one-item lists have been seen by other clients. */
export function unwrapRoutine(body: unknown): unknown {
  let v = isObj(body) && 'routine' in body ? body.routine : body;
  if (Array.isArray(v) && v.length === 1) v = v[0];
  return v;
}

export function parseTemplate(v: unknown): ExerciseTemplate {
  const o = obj(v, 'template');
  return {
    id: str(o.id, 'template.id'),
    title: str(o.title, 'template.title'),
    type: str(o.type, 'template.type'),
    equipment: typeof o.equipment === 'string' ? o.equipment : null,
    muscle: typeof o.primary_muscle_group === 'string' ? o.primary_muscle_group : null,
    isCustom: o.is_custom === true,
  };
}

export function parsePage(v: unknown, key: string): { pageCount: number; items: unknown[] } {
  const o = obj(v, 'page');
  const pageCount = numOrNull(o.page_count, 'page.page_count');
  if (pageCount === null) throw new ContractError('page.page_count: missing');
  return { pageCount, items: arr(o[key], `page.${key}`) };
}
