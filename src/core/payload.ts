import type {
  CreateRoutineBody, ExerciseBody, ExerciseTemplate, Routine, RoutineExercise, RoutineSet, SetBody, UpdateRoutineBody,
  UpdateSetBody,
} from '../hevy/types.ts';
import type { Plan } from './compare.ts';
import { LOADED_TYPES, REP_TYPES, hasOtherTarget, sameRx, specials, warmups, working } from './content.ts';

const setBody = (s: RoutineSet) => ({
  type: s.type,
  weight_kg: s.weightKg,
  reps: s.reps,
  distance_meters: s.distanceMeters,
  duration_seconds: s.durationSeconds,
  custom_metric: s.customMetric,
  rep_range: s.repRange,
});

const withoutEmpty = (s: SetBody) =>
  Object.fromEntries(Object.entries(s).filter(([, v]) => v !== null)) as unknown as UpdateSetBody;

const exerciseBody = (e: RoutineExercise): ExerciseBody => ({
  exercise_template_id: e.templateId,
  superset_id: e.supersetId,
  rest_seconds: e.restSeconds,
  pinned_notes: e.notes.map((content) => ({ content })),
  sets: e.sets.map(setBody),
});

/** The write schema is narrower than the read schema. Refuse values it cannot carry instead of rounding them. */
export function unwritable(exercises: RoutineExercise[]): string[] {
  const out: string[] = [];
  const whole = (v: number | null) => v === null || Number.isInteger(v);
  if (exercises.length === 0) out.push('The routine has no exercises.');
  for (const e of exercises) {
    if (e.sets.length === 0) out.push(`${e.title} has no sets.`);
    if (!whole(e.supersetId) || !whole(e.restSeconds)) out.push(`${e.title} has a rest time or superset Hevy won’t accept back.`);
    if (e.notes.some((n) => n.length < 1 || n.length > 10_000)) out.push(`${e.title} has a note Hevy won’t accept back.`);
    if (e.sets.some((s) => !whole(s.reps) || !whole(s.distanceMeters) || !whole(s.durationSeconds))) {
      out.push(`${e.title} has a fractional target Hevy won’t accept back.`);
    }
  }
  return out;
}

export interface Swap {
  index: number;
  template: ExerciseTemplate;
  weightKg: number | null;
}

export type Draft =
  | { ok: true; exercises: RoutineExercise[]; dropped: string[] }
  | { ok: false; problems: string[] };

/** Builds the second routine from the main one. The main routine's load never reaches a swapped exercise. */
export function draftTarget(source: Routine, sourceTypes: Map<string, string>, swaps: Swap[]): Draft {
  const problems: string[] = [];
  const dropped: string[] = [];
  const exercises = source.exercises.map((e, i): RoutineExercise => {
    const swap = swaps.find((s) => s.index === i);
    if (!swap) return e;
    const { template } = swap;
    if (template.id === e.templateId) problems.push(`${e.title}: pick a different exercise.`);
    if (source.exercises.some((x, j) => j !== i && x.templateId === template.id)) {
      problems.push(`${template.title} is already in this routine, so Mort couldn’t tell the two apart later.`);
    }
    if (swaps.find((s) => s.template.id === template.id) !== swap) {
      problems.push(`${template.title} is picked for two exercises. Pick a different one for each.`);
    }
    if (!REP_TYPES.includes(sourceTypes.get(e.templateId) ?? '') || !REP_TYPES.includes(template.type) || hasOtherTarget(e)) {
      problems.push(`${e.title}: only exercises counted in reps can be swapped for now.`);
    }
    if (specials(e).length > 0) problems.push(`${e.title}: an exercise with drop sets or failure sets can’t be swapped yet.`);
    else if (working(e).length === 0) problems.push(`${e.title}: there is no working set to copy.`);
    if (swap.weightKg !== null && !LOADED_TYPES.includes(template.type)) {
      problems.push(`${template.title} doesn’t take a weight in Hevy. Leave it empty.`);
    }
    const warm = warmups(e).length;
    const left = [e.notes.length > 0 && 'note', warm > 0 && (warm === 1 ? 'warm-up set' : `${warm} warm-up sets`)].filter((x) => x !== false);
    if (left.length > 0) dropped.push(`Your ${left.join(' and ')} on ${e.title} ${left.length > 1 || warm > 1 ? 'stay' : 'stays'} in the main routine only.`);
    return {
      templateId: template.id,
      title: template.title,
      supersetId: e.supersetId,
      restSeconds: e.restSeconds,
      notes: [],
      // Reps set by set, and the lifter's own weight for all of them.
      sets: working(e).map((s) => ({ ...s, weightKg: swap.weightKg })),
    };
  });
  for (const s of swaps) if (!source.exercises[s.index]) problems.push('That exercise is no longer in the main routine.');
  problems.push(...source.fidelity, ...unwritable(exercises));
  return problems.length ? { ok: false, problems } : { ok: true, exercises, dropped };
}

export const createBody = (title: string, folderId: number | null, exercises: RoutineExercise[]): CreateRoutineBody => ({
  routine: { title, folder_id: folderId, exercises: exercises.map(exerciseBody) },
});

/** The home routine as it should look afterwards: today's version with only the approved counts changed. */
export function plannedTarget(home: Routine, plan: Plan): RoutineExercise[] {
  return home.exercises.map((e, i) => {
    const row = plan.rows.find((r) => r.targetIndex === i);
    if (row?.outcome.kind !== 'propose') return e;
    const { sets } = row.outcome;
    // The last guard before a write: everything up to the end is as it was, and only working sets came or went.
    const kept = Math.min(e.sets.length, sets.length);
    const [before, after] = [e.sets.slice(0, kept), sets.slice(0, kept)];
    const moved = [...e.sets.slice(kept), ...sets.slice(kept)];
    if (working({ ...e, sets }).length === 0 || before.some((s, k) => !sameRx(s, after[k]!) || s.weightKg !== after[k]!.weightKg) || moved.some((s) => s.type !== 'normal')) {
      throw new Error('Refusing to change anything but working sets at the end');
    }
    return { ...e, sets };
  });
}

/**
 * `folder_id` is left out: Hevy's spec lists it, but another client reports PUT rejects it. The
 * readback checks the folder instead. `notes` is only sent when Hevy returned it, never guessed.
 * Empty set fields are left out, because PUT answers 400 to a null `rep_range`. POST accepts it.
 */
export function updateBody(home: Routine, exercises: RoutineExercise[]): UpdateRoutineBody {
  return {
    routine: {
      title: home.title,
      ...(home.notes === undefined ? {} : { notes: home.notes }),
      exercises: exercises.map(exerciseBody).map((e) => ({ ...e, sets: e.sets.map(withoutEmpty) })),
    },
  };
}
