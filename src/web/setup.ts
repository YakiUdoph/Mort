import { cannotSwap, search, suggest } from '../core/suggest.ts';
import { LOADED_TYPES, exercisesKey, hasOtherTarget, oneWeight, sameRx, warmups, working } from '../core/content.ts';
import type { ExerciseTemplate, Routine, RoutineExercise, RoutineList, UnreadableRoutine } from '../hevy/types.ts';
import { html } from './html.ts';
import type { Html } from './html.ts';
import { list, post, token } from './layout.ts';
import type { Chrome } from './layout.ts';
import { counted, prescription, reps, unbroken, uncounted, weights } from './parts.ts';
import { picture } from './pictures.ts';
import { MOVED } from '../service.ts';
import { typedWeight } from './units.ts';

export const nameOf = (r: UnreadableRoutine) => r.title ?? 'A routine whose name Mort can’t read';

/** What a free Hevy account can hold. */
const FREE_ROUTINES = 4;

export function chooseRoutine(c: Chrome, { routines, unreadable }: RoutineList): Html {
  const total = routines.length + unreadable.length;
  return html`
<section class="studio dark"><div class="studio-bg" aria-hidden="true"></div><div class="wrap">
<h1>Which routine do you follow at your main gym?</h1>
${total === 0
    ? html`<div class="pane word"><h2>You have no routines yet</h2><p>In Hevy, open Workout, tap New Routine, add an exercise with three identical sets and save. Then refresh this page.</p><div class="acts"><a class="btn" href="/setup">Refresh</a></div></div>`
    : html`${total >= FREE_ROUTINES && html`<div class="memo"><p>Free Hevy accounts can keep ${FREE_ROUTINES} routines, and you have ${total}. Mort adds one, so delete one you don’t need in Hevy first. With Hevy Pro you can go on.</p></div>`}<div class="routines${total > 6 && ' many'}">${routines.map((r) => html`<a class="rt pane" href="/setup/${encodeURIComponent(r.id)}"><span class="fan" aria-hidden="true">${r.exercises.slice(0, 3).map((e) => html`<img src="${c.pic(e.templateId)}" alt="" loading="lazy">`)}</span><b>${r.title}</b><span>${counted(r.exercises.length, 'exercise')}</span></a>`)}
${unreadable.map((r) => html`<div class="rt pane off"><b>Unavailable: ${nameOf(r)}</b><span>Hevy’s data for this routine isn’t in the format Mort expects.<br><small>${r.reason}</small></span></div>`)}</div>
<p class="again"><a class="btn quiet small" href="/setup">Refresh</a></p>`}
<div class="leave">${post(c, '/disconnect', 'Disconnect and delete my data', { look: 'quiet small' })}</div>
</div></section>`;
}

/** The answer that an exercise stays the same. Hevy's own IDs never look like this. */
export const KEEP = 'keep';

/** The answer for one exercise, as typed. */
export interface SwapForm {
  /** The replacement, or `KEEP`. Empty until the lifter answers, and then it stays the same too. */
  pick: string;
  weight: string;
  unit: 'kg' | 'lb';
}

export interface SetupForm {
  gym: string;
  /** The exercise on screen. Null until the lifter picks one. */
  row: number | null;
  q: string;
  swaps: Map<number, SwapForm>;
  /** The exercises of the main routine when these answers were given. */
  seen: string;
}

const FIELDS = { template: 'pick', weight: 'weight', unit: 'unit' } as const;
const MOST_ROWS = 100;

/** The exercise on screen has plain field names. The others travel along as `template3`, `weight3` and `unit3`. */
export function readSetup(p: URLSearchParams): SetupForm {
  const number = Number(p.get('row') || NaN);
  const row = Number.isInteger(number) && number >= 0 && number < MOST_ROWS ? number : null;
  const swaps = new Map<number, SwapForm>();
  const names = [...p.keys()].sort((a, b) => b.length - a.length);
  for (const name of new Set(names)) {
    const [, field, digits] = /^(template|weight|unit)(\d{1,2})?$/.exec(name) ?? [];
    const at = digits === undefined ? row ?? 0 : Number(digits);
    if (!field) continue;
    const entry = swaps.get(at) ?? { pick: '', weight: '', unit: 'kg' as const };
    const value = p.get(name) ?? '';
    swaps.set(at, { ...entry, [FIELDS[field as keyof typeof FIELDS]]: field === 'unit' ? (value === 'lb' ? 'lb' : 'kg') : value.slice(0, field === 'weight' ? 12 : 80) });
  }
  return { gym: (p.get('gym') ?? 'Home').slice(0, 40), row, q: (p.get('q') ?? '').trim().slice(0, 80), swaps, seen: (p.get('seen') ?? '').slice(0, 20) };
}

/** Every answer as form fields, except for the exercise on screen when `but` names it. */
function carried(f: SetupForm, but: number | null = null): [string, string][] {
  return [...f.swaps].filter(([at]) => at !== but)
    .flatMap(([at, s]): [string, string][] => [[`template${at}`, s.pick], [`weight${at}`, s.weight], [`unit${at}`, s.unit === 'lb' ? 'lb' : '']])
    .filter(([, v]) => v !== '');
}

/** The address that shows the setup page with these answers filled in. */
export function setupUrl(id: string, f: SetupForm): string {
  const q = new URLSearchParams();
  for (const [k, v] of [['gym', f.gym], ['row', f.row === null ? '' : String(f.row)], ['q', f.q], ['seen', f.seen], ...carried(f)] as const) if (v !== '') q.set(k, v);
  return `/setup/${encodeURIComponent(id)}?${q}`;
}

const MOST_MATCHES = 12;

/** One card to pick from. */
interface Option {
  value: string;
  label: string;
  picture: string;
  /** Why it can't be picked. */
  not?: string | undefined;
  /** Hevy keeps no weight for it, so there is nothing to type. */
  noWeight?: boolean;
}

function finder(f: SetupForm, options: Option[], found: number, picked: string): Html {
  const title = !f.q ? 'Same muscles, different kit' : found > MOST_MATCHES ? `${MOST_MATCHES} of ${found} matches` : found === 0 ? 'No matches' : `${found} ${found === 1 ? 'match' : 'matches'}`;
  const nothing = f.q ? html`No exercise counted in reps matches “${f.q}”. Try one word, like “press” or “row”.`
    : 'Hevy has no exercise for the same muscle with other equipment. Search for one by name.';
  return html`<div class="swapside"><div class="finder"><h2 id="kit">${title}</h2>
<div class="seek"><label class="field"><span class="vh">Search all exercises</span><input name="q" type="search" enterkeyhint="search" autocomplete="off" maxlength="80" placeholder="Search all exercises" value="${f.q}"></label><button class="btn dark small" name="do" value="find" formnovalidate>Search</button></div>
${f.q && html`<p class="back">${found > MOST_MATCHES && 'Add a word to narrow it down. '}<button class="text" name="do" value="suggest" formnovalidate>Show suggestions</button></p>`}</div>
<div class="options${options.length > 8 && ' many'}" id="find" role="radiogroup" aria-labelledby="kit">${options.map((o) => html`<label class="opt pane${o.not && ' not'}${o.noWeight && ' no-weight'}"><input class="vh" type="radio" name="template" value="${o.value}"${o.value === picked && html` checked`}${o.not && html` disabled`}><img src="${o.picture}" alt=""><span>${o.label}${o.not && html`<small>${o.not}</small>`}</span></label>`)}</div>
${found === 0 && html`<p class="pane none">${nothing}</p>`}</div>`;
}

function inMain(e: RoutineExercise, type: string): Html {
  const sets = working(e);
  const alike = sets.length > 0 && oneWeight(sets) !== undefined && sets.every((s) => sameRx(s, sets[0]!));
  const plus = uncounted(e);
  return html`Main gym, ${counted(sets.length, 'set')}${alike && !hasOtherTarget(e) ? html` of ${unbroken(reps(sets))}, ${weights(sets, type)}` : html`. ${prescription(e, type)}`}${plus && `. ${plus}`}`;
}

const WHY_NOT = {
  special: 'It has a drop set or a failure set, and Mort leaves those to you.',
  not_reps: 'It isn’t counted in reps.',
  no_sets: 'It has no working sets.',
};

export function setup(c: Chrome, r: Routine, f: SetupForm, templates: ExerciseTemplate[], problems: string[]): Html {
  const byId = new Map(templates.map((t) => [t.id, t]));
  const weighed = (id: string) => LOADED_TYPES.includes(byId.get(id)?.type ?? '');
  const typeOf = (e: RoutineExercise) => byId.get(e.templateId)?.type ?? '';
  const stop = (e: RoutineExercise) => cannotSwap(e, byId.get(e.templateId)?.type);
  const problem = [...problems];
  let swaps = f.swaps;
  if (f.seen && f.seen !== exercisesKey(r.exercises)) {
    swaps = new Map();
    if (!problem.includes(MOVED)) problem.push(MOVED);
  }
  // An answer that can't work any more would block the review from a page that doesn't show it.
  for (const [at, s] of swaps) {
    const e = r.exercises[at];
    if (s.pick === '' || s.pick === KEEP || (e && byId.has(s.pick) && !stop(e))) continue;
    swaps = new Map(swaps).set(at, { ...s, pick: '' });
    if (e) problem.push(`${e.title} stays the same for now, because Mort can’t use that swap.`);
  }

  const chosen = f.row !== null && f.row < r.exercises.length ? f.row : Math.max(0, r.exercises.findIndex((e) => !stop(e)));
  const from = r.exercises[chosen];
  if (!from) return html`<section class="studio"><div class="studio-bg" aria-hidden="true"></div><div class="wrap"><div class="pane word"><h1>${r.title} has no exercises</h1><p>Add one in Hevy, then open this page again.</p><div class="acts"><a class="btn dark" href="/setup">Pick another routine</a></div></div></div></section>`;

  const why = stop(from);
  const pictureOf = (e: RoutineExercise) => picture(byId.get(e.templateId)?.equipment);
  const now = swaps.get(chosen);
  /** Replacements picked for the other exercises, and for which one. */
  const taken = new Map([...swaps].flatMap(([at, s]) => (at !== chosen && byId.has(s.pick) ? [[s.pick, r.exercises[at]!.title] as const] : [])));
  const all = f.q ? search(templates, f.q) : suggest(templates, r.exercises, chosen, [...taken.keys()]);
  const mine = byId.get(now?.pick ?? '');
  const offered = all.slice(0, MOST_MATCHES);
  // What is picked already stays on the page, whatever was searched for since.
  const shown = mine && !offered.includes(mine) ? [mine, ...offered] : offered;
  const keep = now?.pick ? KEEP : '';
  const options: Option[] = [
    { value: keep, label: `Keep ${from.title}`, picture: pictureOf(from) },
    ...shown.map((t): Option => ({
      value: t.id, label: `${t.title}${t.isCustom ? ' (custom)' : ''}`, picture: picture(t.equipment),
      not: t === mine ? undefined : taken.has(t.id) ? `Used for ${taken.get(t.id)}` : r.exercises.some((e) => e.templateId === t.id) ? 'Already in this routine' : undefined,
      noWeight: !weighed(t.id),
    })),
  ];
  const unit = now?.unit ?? [...swaps.values()].findLast((s) => s.weight !== '')?.unit ?? 'kg';
  const warm = warmups(from).length;
  const next = r.exercises.findIndex((e, i) => i > chosen && !stop(e));
  const unclear = (s?: SwapForm) => weighed(s?.pick ?? '') && Number.isNaN(typedWeight(s!.weight));
  const answered = (i: number) => (Boolean(swaps.get(i)?.pick) && !unclear(swaps.get(i))) || stop(r.exercises[i]!) !== null;
  const state = (i: number): string => {
    const s = swaps.get(i);
    const to = byId.get(s?.pick ?? '');
    if (to && unclear(s)) return `${to.title}, check the weight`;
    if (to) return `${to.title}, ${weighed(to.id) && s!.weight.trim() ? `${s!.weight.trim()} ${s!.unit}` : 'no weight'}`;
    return answered(i) ? 'Stays the same' : i === chosen ? 'Choosing now' : 'Not done yet';
  };
  return html`
<section class="studio"><div class="studio-bg" aria-hidden="true"></div><div class="wrap">
<form method="post" action="/setup/${encodeURIComponent(r.id)}">${token(c)}<input type="hidden" name="row" value="${chosen}"><input type="hidden" name="was" value="${f.q}"><input type="hidden" name="seen" value="${exercisesKey(r.exercises)}">${carried({ ...f, swaps }, why ? null : chosen).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<button class="vh" name="do" value="enter" tabindex="-1" aria-hidden="true">Continue</button>
<div class="titlebar"><h1>What do you do at ${!f.gym || f.gym === 'Home' ? 'home' : f.gym} instead?</h1>
<label class="field">Second gym<input name="gym" maxlength="40" required autocomplete="off" value="${f.gym}"></label></div>
${problem.length > 0 && html`<div class="memo alert" role="alert"><h2>Mort stopped here. Nothing was saved.</h2>${list(problem)}</div>`}
<div id="row"><p class="progress">${r.exercises.filter((_, i) => answered(i)).length} of ${counted(r.exercises.length, 'exercise')} done. The others stay the same unless you swap them.</p>
<div class="pickrow${r.exercises.length > 6 && ' many'}" role="group" aria-label="Exercises in your main routine">${r.exercises.map((e, i) => html`<button class="chip${answered(i) && ' done'}" name="go" value="${i}" formnovalidate aria-pressed="${i === chosen ? 'true' : 'false'}"><img src="${pictureOf(e)}" alt=""><span>${e.title}<small>${state(i)}</small></span></button>`)}</div></div>
<div class="bench">${!why && finder(f, options, all.length, mine?.id ?? keep)}
<div class="pane big"><div class="was"><img src="${pictureOf(from)}" alt=""><p>${from.title}<span class="n">${inMain(from, typeOf(from))}</span></p></div>
${why ? html`<h2>Mort can’t swap this one</h2><p>${WHY_NOT[why]} It stays the same in your copy.</p>`
    : html`${options.map((o, i) => html`<div class="choice"><div class="hero-obj"><img src="${o.picture}" alt=""></div><h2>${i === 0 ? from.title : o.label}</h2>${i === 0 ? html`<p>Stays the same in your copy, with main’s weights. To swap it, pick what you do there instead.</p>` : o.noWeight && html`<p>Hevy doesn’t keep a weight for this one.</p>`}</div>`)}
<div class="weight"><p id="kg">Weight you use there, for every set. Leave it empty if you don’t want to set one.${warm > 0 && ` ${warm === 1 ? 'The warm-up set isn’t' : `The ${warm} warm-up sets aren’t`} copied.`}</p>
<div class="step"><button type="button" data-step="-1" aria-label="Less weight" hidden>−</button><label><span class="vh">Weight you use there</span><input name="weight" class="n" inputmode="decimal" autocomplete="off" maxlength="8" placeholder="Weight" value="${now?.weight ?? ''}" aria-describedby="kg"></label><button type="button" data-step="1" aria-label="More weight" hidden>+</button>
<span class="unit" role="radiogroup" aria-label="Unit">${(['kg', 'lb'] as const).map((u) => html`<label><input class="vh" type="radio" name="unit" value="${u}"${u === unit && html` checked`}><span>${u}</span></label>`)}</span></div></div>`}
<div class="onward">${next >= 0 && html`<button class="btn quiet" name="next" value="${next}" formnovalidate>Next exercise</button>`}<button class="btn dark" name="do" value="review">Review routine</button></div></div></div>
</form></div></section>`;
}
