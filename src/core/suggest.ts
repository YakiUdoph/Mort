import type { ExerciseTemplate, RoutineExercise } from '../hevy/types.ts';
import { REP_TYPES, hasOtherTarget, specials, working } from './content.ts';

const words = (title: string) => (title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w));

/** Hevy puts the equipment in brackets, as in "Bench Press (Barbell)". The rest is the movement. */
const movement = (title: string) => words(title.replace(/\([^)]*\)/g, ' '));

/** How much two names share: 1 when they use the same words, 0 when they have none in common. */
const closeness = (a: string[], b: string[]) =>
  (a.filter((w) => b.includes(w)).length + b.filter((w) => a.includes(w)).length) / (a.length + b.length || 1);

/** Closest name first, then the shorter name, then the alphabet, so the order never changes between visits. */
function closestFirst(list: ExerciseTemplate[], score: (t: ExerciseTemplate) => number): ExerciseTemplate[] {
  return list
    .map((t) => ({ t, score: score(t) }))
    .sort((a, b) => b.score - a.score || a.t.title.length - b.t.title.length || a.t.title.localeCompare(b.t.title, 'en'))
    .map(({ t }) => t);
}

/** Same main muscle, other equipment, counted in reps, and not in the routine yet. `taken` are the replacements picked for other exercises. */
export function suggest(all: ExerciseTemplate[], routine: RoutineExercise[], row: number, taken: string[] = []): ExerciseTemplate[] {
  const from = all.find((t) => t.id === routine[row]?.templateId);
  if (!from?.muscle) return [];
  const used = new Set([...routine.map((e) => e.templateId), ...taken]);
  const name = movement(from.title);
  const fits = all.filter((t) =>
    t.muscle === from.muscle && t.equipment !== null && t.equipment !== from.equipment && REP_TYPES.includes(t.type) && !used.has(t.id));
  return closestFirst(fits, (t) => closeness(name, movement(t.title))).slice(0, 6);
}

/** Every exercise counted in reps whose name has all the words typed. */
export function search(all: ExerciseTemplate[], q: string): ExerciseTemplate[] {
  const typed = q.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = all.filter((t) => REP_TYPES.includes(t.type) && typed.every((w) => t.title.toLowerCase().includes(w)));
  return closestFirst(fits, (t) => closeness(words(q), words(t.title)));
}

/** Why Mort would refuse to swap this exercise. `draftTarget` has the final word. */
export function cannotSwap(e: RoutineExercise, type: string | undefined): 'not_reps' | 'special' | 'no_sets' | null {
  if (!REP_TYPES.includes(type ?? '') || hasOtherTarget(e)) return 'not_reps';
  if (specials(e).length > 0) return 'special';
  return working(e).length === 0 ? 'no_sets' : null;
}
