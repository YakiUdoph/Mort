import { cannotSwap, search, suggest } from '../core/suggest.ts';
import { LOADED_TYPES, isStraight } from '../core/content.ts';
import type { ExerciseTemplate, Routine, RoutineExercise, RoutineList, UnreadableRoutine } from '../hevy/types.ts';
import { html } from './html.ts';
import type { Html } from './html.ts';
import { list, post, token } from './layout.ts';
import type { Chrome } from './layout.ts';
import { counted, prescription, reps } from './parts.ts';
import { picture } from './pictures.ts';
import { load } from './units.ts';

export const nameOf = (r: UnreadableRoutine) => r.title ?? 'A routine whose name Mort can’t read';

export function chooseRoutine(c: Chrome, { routines, unreadable }: RoutineList): Html {
  const total = routines.length + unreadable.length;
  return html`
<section class="studio dark"><div class="studio-bg" aria-hidden="true"></div><div class="wrap">
<h1>Which routine do you follow at your main gym?</h1>
${total === 0
    ? html`<div class="pane word"><h2>You have no routines yet</h2><p>In Hevy, open Workout, tap New Routine, add an exercise with three identical sets and save. Then refresh this page.</p><div class="acts"><a class="btn" href="/setup">Refresh</a></div></div>`
    : html`<div class="routines${total > 6 && ' many'}">${routines.map((r) => html`<a class="rt pane" href="/setup/${encodeURIComponent(r.id)}"><span class="fan" aria-hidden="true">${r.exercises.slice(0, 3).map((e) => html`<img src="${c.pic(e.templateId)}" alt="" loading="lazy">`)}</span><b>${r.title}</b><span>${counted(r.exercises.length, 'exercise')}</span></a>`)}
${unreadable.map((r) => html`<div class="rt pane off"><b>Unavailable: ${nameOf(r)}</b><span>Hevy’s data for this routine isn’t in the format Mort expects.<br><small>${r.reason}</small></span></div>`)}</div>
<p class="again"><a class="btn quiet small" href="/setup">Refresh</a></p>`}
<div class="leave">${post(c, '/disconnect', 'Disconnect and delete my data', { look: 'quiet small' })}</div>
</div></section>`;
}

export interface SetupForm {
  gym: string;
  /** Null until the lifter picks one. */
  row: number | null;
  q: string;
  pick: string;
  weight: string;
  unit: 'kg' | 'lb';
}

export function readSetup(p: URLSearchParams): SetupForm {
  const row = Number(p.get('row') ?? NaN);
  return {
    gym: (p.get('gym') ?? 'Home').slice(0, 40), row: Number.isInteger(row) && row >= 0 ? row : null, q: (p.get('q') ?? '').trim().slice(0, 80),
    pick: p.get('template') ?? '', weight: (p.get('weight') ?? '').slice(0, 12), unit: p.get('unit') === 'lb' ? 'lb' : 'kg',
  };
}

/** The address that shows the setup page with these answers filled in. */
export function setupUrl(id: string, f: Partial<SetupForm>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ gym: f.gym, row: f.row, q: f.q, template: f.pick, weight: f.weight, unit: f.unit })) {
    if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  }
  return `/setup/${encodeURIComponent(id)}?${q}`;
}

const MOST_MATCHES = 12;

function finder(f: SetupForm, options: ExerciseTemplate[], found: number, picked: string): Html {
  const title = !f.q ? 'Same muscles, different kit'
    : found > options.length ? `${options.length} of ${found} matches` : found === 0 ? 'No matches' : `${found} ${found === 1 ? 'match' : 'matches'}`;
  const nothing = f.q ? html`No exercise counted in reps matches “${f.q}”. Try one word, like “press” or “row”.`
    : 'Hevy has no exercise for the same muscle with other equipment. Search for one by name.';
  return html`<div class="swapside"><div class="finder"><h2 id="kit">${title}</h2>
<div class="seek"><label class="field"><span class="vh">Search all exercises</span><input name="q" type="search" enterkeyhint="search" autocomplete="off" maxlength="80" placeholder="Search all exercises" value="${f.q}"></label><button class="btn dark small" name="do" value="find" formnovalidate>Search</button></div>
${f.q && html`<p class="back">${found > options.length && 'Add a word to narrow it down. '}<button class="text" name="do" value="suggest" formnovalidate>Show suggestions</button></p>`}</div>
${options.length === 0 ? html`<p class="pane none" id="find">${nothing}</p>`
    : html`<div class="options${options.length > 6 && ' many'}" id="find" role="radiogroup" aria-labelledby="kit">${options.map((t) => html`<label class="opt pane"><input class="vh" type="radio" name="template" value="${t.id}"${t.id === picked && html` checked`}><img src="${picture(t.equipment)}" alt=""><span>${t.title}${t.isCustom && ' (custom)'}</span></label>`)}</div>`}</div>`;
}

const inMain = (e: RoutineExercise, type: string) => {
  const s = e.sets[0];
  return isStraight(e) && s ? `Main gym, ${counted(e.sets.length, 'set')} of ${reps(s)}, ${load(s.weightKg)}` : `Main gym, ${counted(e.sets.length, 'set')}. ${prescription(e, type)}`;
};

export function setup(c: Chrome, r: Routine, f: SetupForm, templates: ExerciseTemplate[], problem: string[]): Html {
  const byId = new Map(templates.map((t) => [t.id, t]));
  const typeOf = (e: RoutineExercise) => byId.get(e.templateId)?.type ?? '';
  const stop = (e: RoutineExercise) => cannotSwap(e, byId.get(e.templateId)?.type);
  const chosen = f.row !== null && f.row < r.exercises.length ? f.row : Math.max(0, r.exercises.findIndex((e) => !stop(e)));
  const from = r.exercises[chosen];
  if (!from) return html`<section class="studio"><div class="studio-bg" aria-hidden="true"></div><div class="wrap"><div class="pane word"><h1>${r.title} has no exercises</h1><p>Add one in Hevy, then open this page again.</p><div class="acts"><a class="btn dark" href="/setup">Pick another routine</a></div></div></div></section>`;

  const why = stop(from);
  const all = f.q ? search(templates, f.q) : suggest(templates, r.exercises, chosen);
  const options = why ? [] : all.slice(0, f.q ? MOST_MATCHES : all.length);
  const picked = options.some((t) => t.id === f.pick) ? f.pick : options[0]?.id ?? '';
  const pictureOf = (e: RoutineExercise) => picture(byId.get(e.templateId)?.equipment);
  return html`
<section class="studio"><div class="studio-bg" aria-hidden="true"></div><div class="wrap">
<form method="post" action="/setup/${encodeURIComponent(r.id)}">${token(c)}<input type="hidden" name="row" value="${chosen}"><input type="hidden" name="was" value="${f.q}">
<button class="vh" name="do" value="enter" tabindex="-1" aria-hidden="true">Continue</button>
<div class="titlebar"><h1>What do you do at ${!f.gym || f.gym === 'Home' ? 'home' : f.gym} instead?</h1>
<label class="field">Second gym<input name="gym" maxlength="40" required autocomplete="off" value="${f.gym}"></label></div>
${problem.length > 0 && html`<div class="memo alert" role="alert"><h2>Mort stopped here. Nothing was saved.</h2>${list(problem)}</div>`}
<div id="row"><div class="pickrow${r.exercises.length > 6 && ' many'}" role="group" aria-label="Exercise to swap">${r.exercises.map((e, i) => html`<button class="chip" name="go" value="${i}" formnovalidate aria-pressed="${i === chosen ? 'true' : 'false'}"><img src="${pictureOf(e)}" alt="">${e.title}</button>`)}</div></div>
<div class="bench">${!why && finder(f, options, all.length, picked)}
<div class="pane big"><div class="was"><img src="${pictureOf(from)}" alt=""><p>${from.title}<span class="n">${inMain(from, typeOf(from))}</span></p></div>
${why ? html`<h2>Mort can’t swap this one yet</h2><p>${why === 'uneven' ? 'Its working sets aren’t all the same, warm-ups included. Mort can only swap an exercise with identical sets.' : 'It isn’t counted in reps.'} Pick another exercise above.</p>`
    : options.length === 0 ? html`<h2>Pick what you do there</h2><p>Search for an exercise, and it shows up here.</p>`
    : html`${options.map((t) => html`<div class="choice"><div class="hero-obj"><img src="${picture(t.equipment)}" alt=""></div><h2>${t.title}</h2>${!LOADED_TYPES.includes(t.type) && html`<p>Hevy doesn’t keep a weight for this one. Leave the weight empty.</p>`}</div>`)}
<div class="weight"><p id="kg">Weight you use there. Leave it empty if you don’t want to set one.</p>
<div class="step"><button type="button" data-step="-1" aria-label="Less weight" hidden>−</button><label><span class="vh">Weight you use there</span><input name="weight" class="n" inputmode="decimal" autocomplete="off" maxlength="8" value="${f.weight}" aria-describedby="kg"></label><button type="button" data-step="1" aria-label="More weight" hidden>+</button>
<span class="unit" role="radiogroup" aria-label="Unit">${(['kg', 'lb'] as const).map((u) => html`<label><input class="vh" type="radio" name="unit" value="${u}"${u === f.unit && html` checked`}><span>${u}</span></label>`)}</span></div>
<button class="btn dark" name="do" value="review">Review routine</button></div>`}</div></div>
</form></div></section>`;
}
