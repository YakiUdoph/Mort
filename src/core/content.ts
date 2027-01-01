import { createHash } from 'node:crypto';
import type { Routine, RoutineExercise, RoutineSet } from '../hevy/types.ts';

/** Hevy may round a converted pound load. Anything beyond 10 g is treated as a real difference. */
export const WEIGHT_TOLERANCE_KG = 0.01;

export const REP_TYPES = ['weight_reps', 'reps_only', 'bodyweight_reps', 'bodyweight_assisted_reps'];
export const LOADED_TYPES = ['weight_reps', 'bodyweight_assisted_reps'];

const rangeKey = (s: RoutineSet) => (s.repRange ? [s.repRange.start, s.repRange.end] : null);

/** The training prescription without load: set type, reps and any other targets. */
const rxKey = (s: RoutineSet) =>
  JSON.stringify([s.type, s.reps, rangeKey(s), s.distanceMeters, s.durationSeconds, s.customMetric]);

export const sameRx = (a: RoutineSet, b: RoutineSet) => rxKey(a) === rxKey(b);

export const sameRxList = (a: RoutineSet[], b: RoutineSet[]) =>
  a.length === b.length && a.every((s, i) => sameRx(s, b[i]!));

const exerciseKey = (e: RoutineExercise) => [
  e.templateId, e.supersetId, e.restSeconds, e.notes, e.sets.map((s) => [rxKey(s), s.weightKg]),
];

export const sameExercise = (a: RoutineExercise, b: RoutineExercise) =>
  JSON.stringify(exerciseKey(a)) === JSON.stringify(exerciseKey(b));

/**
 * Everything the lifter can see plus Hevy's own update time. The time is included because
 * routine-level notes are not returned, so a change there is only visible as a newer time.
 */
export function fingerprint(r: Routine): string {
  const content = [r.id, r.title, r.folderId, r.notes ?? null, r.updatedAt, r.exercises.map(exerciseKey)];
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

/** Changes when the exercises or their order do. Answers given by position can't outlive that. */
export const exercisesKey = (exercises: RoutineExercise[]) =>
  createHash('sha256').update(JSON.stringify(exercises.map((e) => e.templateId))).digest('hex').slice(0, 12);

/** The sets Mort counts. Warm-ups never count, and drop sets and failure sets are left to the lifter. */
export const working = (e: RoutineExercise) => e.sets.filter((s) => s.type === 'normal');
export const warmups = (e: RoutineExercise) => e.sets.filter((s) => s.type === 'warmup');
export const specials = (e: RoutineExercise) => e.sets.filter((s) => s.type === 'dropset' || s.type === 'failure');

/** True when a working set has a target besides reps, such as seconds or meters. */
export const hasOtherTarget = (e: RoutineExercise) =>
  working(e).some((s) => s.distanceMeters !== null || s.durationSeconds !== null || s.customMetric !== null);

export const sameWeight = (a: number | null, b: number | null) =>
  a === null || b === null ? a === b : Math.abs(a - b) <= WEIGHT_TOLERANCE_KG;

/** The weight every one of these sets has. Undefined when they differ or there are none. */
export const oneWeight = (sets: RoutineSet[]): number | null | undefined =>
  (sets.every((s) => sameWeight(s.weightKg, sets[0]!.weightKg)) ? sets[0]?.weightKg : undefined);

/** The same reps and the same weight, set by set. */
export const sameSets = (a: RoutineSet[], b: RoutineSet[]) =>
  sameRxList(a, b) && a.every((s, i) => sameWeight(s.weightKg, b[i]!.weightKg));

const allAlike = (sets: RoutineSet[]) => sets.every((s) => sameRx(s, sets[0]!));

/**
 * The home exercise with as many working sets as main has now. Sets are only added or removed at the
 * end, and warm-ups stay where they are. Answers with a reason when that would take a guess.
 */
export function resize(home: RoutineExercise, main: RoutineSet[]): RoutineSet[] | string {
  const own = working(home);
  const extra = own.length - main.length;
  if (extra > 0) {
    if (home.sets.slice(-extra).some((s) => s.type !== 'normal')) return 'A warm-up set comes after your last working set here, so Mort can’t tell which set to remove.';
    return home.sets.slice(0, -extra);
  }
  if (own.length === 0) return 'You have no working set here, so Mort can’t tell which weight a new one should have.';
  const weightKg = oneWeight(own);
  if (weightKg === undefined) return 'Your working sets here don’t all have the same weight, so Mort can’t tell which weight a new set should have.';
  // The reps follow main set by set. A lifter who does other reps here keeps those, if every set is the same.
  const follows = own.every((s, i) => sameRx(s, main[i]!));
  if (!follows && !(allAlike(own) && allAlike(main))) return 'Your reps here are different from main, so Mort can’t tell how many a new set should have.';
  const added = main.slice(own.length).map((s) => ({ ...(follows ? s : own[0]!), weightKg }));
  return [...home.sets, ...added];
}

export interface ExpectedRoutine {
  title: string;
  /** Undefined when the folder is chosen by Hevy and only recorded, not checked. */
  folderId?: number | null;
  notes?: string | null;
  exercises: RoutineExercise[];
}

/** Lists every way the routine read back differs from the one we meant to save. */
export function diffRoutine(want: ExpectedRoutine, got: Routine): string[] {
  const out: string[] = [];
  if (want.title !== got.title) out.push('The routine name is different.');
  if (want.folderId !== undefined && want.folderId !== got.folderId) out.push('The routine moved to another folder.');
  if (want.notes !== undefined && want.notes !== got.notes) out.push('The routine notes are different.');
  if (want.exercises.length !== got.exercises.length) {
    out.push(`Expected ${want.exercises.length} exercises, found ${got.exercises.length}.`);
    return out;
  }
  want.exercises.forEach((w, i) => {
    const g = got.exercises[i]!;
    const name = w.title;
    if (w.templateId !== g.templateId) {
      out.push(`${name}: a different exercise is in this position.`);
      return;
    }
    if (w.supersetId !== g.supersetId) out.push(`${name}: the superset is different.`);
    if (w.restSeconds !== g.restSeconds) out.push(`${name}: the rest time is different.`);
    if (JSON.stringify(w.notes) !== JSON.stringify(g.notes)) out.push(`${name}: the notes are different.`);
    if (w.sets.length !== g.sets.length) {
      out.push(`${name}: expected ${w.sets.length} sets, found ${g.sets.length}.`);
      return;
    }
    w.sets.forEach((s, j) => {
      const h = g.sets[j]!;
      if (!sameRx(s, h)) out.push(`${name}, set ${j + 1}: the reps or set type are different.`);
      if (!sameWeight(s.weightKg, h.weightKg)) out.push(`${name}, set ${j + 1}: the weight is different.`);
    });
  });
  return out;
}
