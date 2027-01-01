import { sameRx } from '../core/content.ts';
import type { RoutineExercise, RoutineSet } from '../hevy/types.ts';
import { html } from './html.ts';
import type { Html } from './html.ts';
import { load } from './units.ts';

/** Sets drawn as plates on a bar. `ask` plates wait for a yes, `fresh` ones slide on, `off` ones would go. */
export function plates(n: number, { ask = 0, fresh = 0, off = 0 } = {}): Html {
  const total = n + ask + off;
  const draw = (count: number, look: string) => Array.from({ length: Math.min(count, 24) }, () => html`<i${look && html` class="${look}"`}></i>`);
  return html`<span class="sets${total > 8 && ' lots'}" aria-hidden="true">${draw(n - fresh, '')}${draw(fresh, 'new')}${draw(ask, 'ask')}${draw(off, 'off')}</span>`;
}

export const reps = (s: RoutineSet) => {
  if (s.repRange) return `${s.repRange.start ?? '?'}–${s.repRange.end ?? '?'}\u00a0reps`;
  return s.reps === null ? 'reps open' : `${s.reps}\u00a0reps`;
};

export const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

const BODYWEIGHT = ['reps_only', 'bodyweight_reps'];

/** One line for the sets of an exercise, without how many there are. */
export function prescription(e: RoutineExercise, type: string): string {
  const s = e.sets[0];
  if (!s) return 'No sets';
  if (!e.sets.every((x) => sameRx(x, s) && x.weightKg === s.weightKg)) return 'Sets aren’t all the same';
  const timed = [s.durationSeconds !== null && `${s.durationSeconds}\u00a0seconds`, s.distanceMeters !== null && `${s.distanceMeters}\u00a0m`].filter((x) => x !== false);
  if (timed.length && s.reps === null && !s.repRange) return [...(s.weightKg === null ? [] : [load(s.weightKg)]), ...timed].join(', ');
  const weight = s.weightKg === null && BODYWEIGHT.includes(type) ? 'Bodyweight' : load(s.weightKg);
  const line = [weight, reps(s), ...timed].join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** Long names get smaller type, so they stay inside their half of the screen. */
export const size = (name: string) => (name.length > 44 ? 'longer' : name.length > 20 ? 'long' : '');
