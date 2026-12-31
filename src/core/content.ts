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

/** Ordinary straight sets: every set is `normal` and identical, load included, with rep targets only. */
export function isStraight(e: RoutineExercise): boolean {
  const first = e.sets[0];
  return (
    first !== undefined &&
    e.sets.every(
      (s) =>
        s.type === 'normal' && s.distanceMeters === null && s.durationSeconds === null && s.customMetric === null &&
        sameRx(s, first) && s.weightKg === first.weightKg,
    )
  );
}

const sameWeight = (a: number | null, b: number | null) =>
  a === null || b === null ? a === b : Math.abs(a - b) <= WEIGHT_TOLERANCE_KG;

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
