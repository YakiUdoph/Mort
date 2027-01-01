import { oneWeight, sameRx, specials, warmups, working } from '../core/content.ts';
import type { RoutineExercise, RoutineSet } from '../hevy/types.ts';
import { html } from './html.ts';
import type { Html } from './html.ts';
import { inKg, inLb, load } from './units.ts';

/** Sets drawn as plates on a bar. `ask` plates wait for a yes, `fresh` ones slide on, `off` ones would go. `warm` ones are warm-ups. */
export function plates(n: number, { ask = 0, fresh = 0, off = 0, warm = 0 } = {}): Html {
  const total = n + ask + off + warm;
  const draw = (count: number, look: string) => Array.from({ length: Math.min(count, 24) }, () => html`<i${look && html` class="${look}"`}></i>`);
  return html`<span class="sets${total > 8 && ' lots'}" aria-hidden="true">${draw(warm, 'warm')}${draw(n - fresh, '')}${draw(fresh, 'new')}${draw(ask, 'ask')}${draw(off, 'off')}</span>`;
}

export const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** One value when every set has the same one, otherwise each set's own: "80 / 80 / 82.5". */
const each = (values: string[]) => (new Set(values).size === 1 ? values[0]! : values.join(' / '));

const BODYWEIGHT = ['reps_only', 'bodyweight_reps'];

export function weights(sets: RoutineSet[], type = ''): string {
  const one = oneWeight(sets);
  if (one !== undefined) return one === null && BODYWEIGHT.includes(type) ? 'bodyweight' : load(one);
  const list = (show: (kg: number) => string) => sets.map((s) => (s.weightKg === null ? 'none' : show(s.weightKg))).join(' / ');
  return `${list(inKg)}\u00a0kg (${list(inLb)}\u00a0lb)`;
}

export function reps(sets: RoutineSet[]): string {
  const list = sets.map((s) => (s.repRange ? `${s.repRange.start ?? '?'}–${s.repRange.end ?? '?'}` : s.reps === null ? 'open' : String(s.reps)));
  return each(list) === 'open' ? 'reps open' : `${each(list)}\u00a0reps`;
}

/** Kept on one line, unless it's longer than half a phone screen. */
export const unbroken = (text: string): Html | string => (text.length > 20 ? text : html`<span class="nb">${text}</span>`);

/** One line for the working sets of an exercise, without how many there are. */
export function prescription(e: RoutineExercise, type: string): Html | string {
  const sets = working(e);
  const first = sets[0];
  if (!first) return 'No working sets';
  const measured = (has: (s: RoutineSet) => number | null, unit: string) =>
    (sets.some((s) => has(s) !== null) ? [`${each(sets.map((s) => String(has(s) ?? 'open')))}\u00a0${unit}`] : []);
  const other = [...measured((s) => s.durationSeconds, 'seconds'), ...measured((s) => s.distanceMeters, 'm')];
  const noReps = other.length > 0 && sets.every((s) => s.reps === null && !s.repRange);
  const [start, ...rest] = [...(noReps && oneWeight(sets) === null ? [] : [weights(sets, type)]), ...(noReps ? [] : [reps(sets)]), ...other] as [string, ...string[]];
  return html`${start.charAt(0).toUpperCase() + start.slice(1)}${rest.map((part) => html`, ${unbroken(part)}`)}`;
}

/** The sets Mort doesn't count, in words. Empty when there are none. */
export function uncounted(e: RoutineExercise): string {
  const other = specials(e);
  const parts = [
    [warmups(e).length, 'warm-up set'], [other.filter((s) => s.type === 'dropset').length, 'drop set'], [other.filter((s) => s.type === 'failure').length, 'failure set'],
  ] as const;
  const list = parts.filter(([n]) => n > 0).map(([n, what]) => counted(n, what));
  return list.length ? `Plus ${list.join(' and ')}` : '';
}

/** What an approved change does to the sets, when it isn't simply one more or one fewer of the same. */
export function changedSets(before: RoutineExercise, after: RoutineSet[]): string {
  const [was, now] = [working(before), working({ ...before, sets: after })];
  const all = [...was, ...now];
  if (oneWeight(all) !== undefined && all.every((s) => sameRx(s, all[0]!))) return '';
  const [moved, added] = now.length > was.length ? [now.slice(was.length), true] as const : [was.slice(now.length), false] as const;
  const what = `${reps(moved)}, ${weights(moved)}`;
  if (added) return `${moved.length === 1 ? 'New set' : 'New sets'}: ${what}.`;
  return `${moved.length === 1 ? 'The last set goes' : `The last ${moved.length} sets go`}: ${what}.`;
}

/** New sets that come over from main as they are. Always says the reps and the weight of each. */
export function newSets(sets: RoutineSet[], type: string): string {
  const each = sets.map((s) => `${reps([s])}, ${weights([s], type)}`);
  if (sets.length === 1) return `New set: ${each[0]}.`;
  return new Set(each).size === 1 ? `${sets.length} new sets, each ${each[0]}.` : `New sets: ${each.join(', then ')}.`;
}

/** Long names get smaller type, so they stay inside their half of the screen. */
export const size = (name: string) => (name.length > 44 ? 'longer' : name.length > 20 ? 'long' : '');
