import type { Outcome, RowPlan } from '../core/compare.ts';
import type { Routine, RoutineExercise, UnreadableRoutine } from '../hevy/types.ts';
import type { Check } from '../service.ts';
import type { CreateChange, Link, Operation } from '../store.ts';
import { html } from './html.ts';
import type { Html } from './html.ts';
import { READING, busy, list, message, post, token } from './layout.ts';
import type { Chrome } from './layout.ts';
import { exercisesKey, oneWeight, sameRxList, specials, warmups, working } from '../core/content.ts';
import { changedSets, counted, newSets, plates, prescription, size, uncounted } from './parts.ts';
import { KEEP, nameOf, setupUrl } from './setup.ts';
import { load } from './units.ts';

/** One exercise on both sides of the screen. */
interface Row {
  main: RoutineExercise;
  home: RoutineExercise;
  mainType: string;
  homeType: string;
  /** The number of working sets the second routine would get. */
  to?: number | undefined;
  /** Just saved, so its last set slides on. */
  saved?: boolean;
  /** What Mort has to say about this exercise. */
  tell?: Html | null;
}

interface Screen {
  main: string;
  home: string;
  /** The line under the second routine's name. */
  sub: string;
  gym: string;
  rows: Row[];
  /** Anything to read before the exercises. */
  before?: Html | null;
  after?: Html | null;
  dock: Html;
  /** Unlinking and disconnecting. Left out while something is waiting for an answer. */
  leave?: boolean;
}

const count = (e: RoutineExercise) => working(e).length;

function hub(r: Row, gym: string): Html {
  const [m, h] = [count(r.main), count(r.home)];
  const wide = Math.max(m, h, r.to ?? 0) > 9 && ' wide';
  if (r.to !== undefined) return html`<div class="hub diff${wide}"><span class="n"><span aria-hidden="true">${h} → ${r.to}</span><span class="vh">${h} to ${r.to}</span><small>sets</small></span></div>`;
  if (m !== h) return html`<div class="hub clash${wide}" role="img" aria-label="Main has ${m} sets, ${gym} has ${h}"><span class="n"><b>${m}</b><b>${h}</b></span></div>`;
  return html`<div class="hub${r.saved && ' ok'}"><span class="n">${h}<small>${h === 1 ? 'set' : 'sets'}</small></span></div>`;
}

const extra = (e: RoutineExercise) => uncounted(e) && html`<p class="plus n">${uncounted(e)}</p>`;

function exerciseRow(c: Chrome, r: Row, gym: string): Html {
  const [m, h] = [count(r.main), count(r.home)];
  const to = r.to ?? h;
  const more = Math.max(0, to - h);
  return html`<li${(r.to !== undefined || r.tell || r.saved) && html` class="now"`}><div class="cell m"><img src="${c.pic(r.main.templateId)}" alt=""><div><h3><span class="vh">Main gym: </span>${r.main.title}</h3><p class="n">${prescription(r.main, r.mainType)}</p>${extra(r.main)}${plates(m, { fresh: Math.min(more, m), warm: warmups(r.main).length })}</div></div>
${hub(r, gym)}
<div class="cell h"><img src="${c.pic(r.home.templateId)}" alt=""><div><h3><span class="vh">${gym}: </span>${r.home.title}</h3><p class="n">${prescription(r.home, r.homeType)}</p>${extra(r.home)}${plates(Math.min(h, to), { ask: more, off: Math.max(0, h - to), fresh: r.saved ? 1 : 0, warm: warmups(r.home).length })}</div></div>${r.tell && html`<div class="tell n">${r.tell}</div>`}</li>`;
}

const split = (c: Chrome, s: Screen): Html => html`
<section class="split">
<div class="split-head"><div class="sh sh-main"><h1 class="${size(s.main)}">${s.main}</h1><p>Main gym</p></div><div class="sh sh-home"><h2 class="${size(s.home)}">${s.home}</h2><p>${s.sub}</p></div></div>
${s.before}<ul class="rows${s.rows.length > 6 && ' many'}">${s.rows.map((r) => exerciseRow(c, r, s.gym))}</ul>${s.after}
${s.leave && html`<div class="leave">${post(c, '/link/unlink', 'Unlink', { look: 'quiet small' })}${post(c, '/disconnect', 'Disconnect and delete my data', { look: 'quiet small' })}</div>`}
</section>${s.dock}`;

/** What Mort says now, and the next button. */
const dock = (title: string, text: Html | string, actions: Html, role: 'status' | 'alert' = 'status', warning: Html | null = null): Html => html`
<div class="dock" id="dock" role="${role}"><div><b>${title}</b><p>${text}</p>${warning}</div><div class="acts">${actions}</div></div>`;

/** In the dock, because that is on screen however far down the page is. */
const REFRESH = html`<p class="warn"><strong>Refresh Hevy before you edit this routine there.</strong> A page that was already open can overwrite this change.</p>`;

const checkAgain = (c: Chrome, label = 'Check for changes') => post(c, '/link/check', label, { busy: READING });
const SAVING = ['Saving, then reading it back', 'Keep this page open.'] as const;
const notNow = html`<a class="btn quiet" href="/link">Not now</a>`;

const lastConfirmed = (l: Link): Row[] =>
  l.rows.map((r) => ({ main: r.source, home: r.target, mainType: r.sourceType, homeType: r.targetType }));

export interface Names { main: string | null; home: string | null }
const titles = (l: Link, n: Names) => ({ main: n.main ?? 'Main routine', home: n.home ?? `${l.gymName} routine`, gym: l.gymName });

export const linked = (c: Chrome, l: Link, names: Names): Html => split(c, {
  ...titles(l, names), sub: l.gymName, rows: lastConfirmed(l), leave: true,
  dock: dock(`Your ${l.gymName} routine`, 'This is how Mort last confirmed both routines. Check for changes to read them from Hevy again.', checkAgain(c)),
});

export function reviewCreate(c: Chrome, op: Operation, change: CreateChange): Html {
  const back = setupUrl(change.sourceId, {
    gym: change.gymName, row: change.swapped[0] ?? 0, q: '', seen: exercisesKey(change.sourceExercises),
    swaps: new Map(change.exercises.map((e, i) => {
      const weight = e.sets[0]?.weightKg ?? null;
      return [i, change.swapped.includes(i) ? { pick: e.templateId, weight: weight === null ? '' : String(weight), unit: 'kg' } : { pick: KEEP, weight: '', unit: 'kg' }];
    })),
  });
  return split(c, {
    main: mainTitle(change), home: change.title, gym: change.gymName, sub: 'New routine, not created yet', rows: createRows(change),
    before: change.dropped.length > 0 && html`<div class="memo"><h3>Not copied</h3>${list(change.dropped)}</div>` || null,
    dock: dock(`Create ${change.title}?`, 'This adds one new routine to Hevy. Your main routine isn’t changed.',
      html`<a class="btn quiet" href="${back}">Go back</a>${post(c, `/op/${op.id}/apply`, `Create ${change.gymName} routine`, { busy: ['Creating, then reading it back', 'Keep this page open.'] })}`),
  });
}

/** The copy is named after the main routine, so its name holds both. */
const mainTitle = (change: CreateChange) => change.title.slice(0, -` (${change.gymName})`.length);

const createRows = (change: CreateChange): Row[] => change.sourceExercises.map((main, i) => {
  const home = change.exercises[i]!;
  return { main, home, mainType: change.types[main.templateId] ?? '', homeType: change.types[home.templateId] ?? '' };
});

/** Which sets come or go. Empty when the plates already say it all. */
const moved = (o: Extract<Outcome, { kind: 'propose' }>, home: RoutineExercise, type: string): string =>
  (o.fromMain ? newSets(o.sets.slice(home.sets.length), type) : changedSets(home, o.sets));

/** The sentence about one exercise. Empty when there is nothing to add. */
function say(o: Outcome, mainExercise: RoutineExercise, homeExercise: RoutineExercise, type: string): string {
  const [main, home] = [count(mainExercise), count(homeExercise)];
  const special = sameSpecials(mainExercise, homeExercise) ? '' : 'The drop sets or failure sets are different. Mort leaves those to you.';
  switch (o.kind) {
    case 'converged': return `Both routines already have ${counted(home, 'set')}.`;
    case 'keep_home': return 'Stays as it is.';
    case 'kept_local': return `You changed this one here only, so it stays at ${counted(home, 'set')}. Main has ${main}. ${special}`.trim();
    case 'manual': return `${o.reason} You can change it in Hevy.`;
    case 'conflict': return `Before: main ${o.priorMain}, here ${o.priorHome}. Now: main ${o.main}, here ${o.home}.`;
    // Only shown when the counts differ, and that only happens after the lifter chose to keep home.
    case 'unchanged': return `${main === home ? '' : `You chose to keep this one at ${counted(home, 'set')}. Main has ${main}. `}${special}`.trim();
    case 'propose': return moved(o, homeExercise, type);
  }
}

const sameSpecials = (a: RoutineExercise, b: RoutineExercise) => sameRxList(specials(a), specials(b));
const LEAVE_OPEN = 'Choose for each one above. Anything you leave open stays as it is for now.';
const pending = (r: RowPlan) => r.outcome.kind === 'conflict' || r.outcome.kind === 'manual';

/** The choices for one exercise, sent with the form called `choices`. */
function choose(r: RowPlan): Html | null {
  const { outcome: o } = r;
  const name = `choice:${r.rowId}`;
  if (o.kind === 'manual') return html`<span class="picks"><label class="pick"><input type="checkbox" form="choices" name="${name}" value="home">Keep it as it is</label></span>`;
  if (o.kind !== 'conflict') return null;
  return html`<span class="picks"><label class="pick"><input type="radio" form="choices" name="${name}" value="home">Keep ${counted(o.home, 'set')}</label>
${o.noMain ?? html`<label class="pick"><input type="radio" form="choices" name="${name}" value="main">Use ${counted(o.main, 'set')}</label>`}</span>`;
}

/** One exercise needs an answer and nothing else is waiting, so the dock asks. */
function askOne(r: RowPlan, sentence: string): { title: string; text: string; buttons: Html } {
  const { outcome: o, targetTitle } = r;
  const button = (value: string, label: string, look = '') => html`<button class="btn${look}" name="choice:${r.rowId}" value="${value}">${label}</button>`;
  if (o.kind === 'conflict') {
    return {
      title: 'Both routines changed. Which count is right?', text: `${targetTitle}. ${sentence}${o.noMain === null ? '' : ` ${o.noMain}`}`,
      buttons: html`${button('home', `Keep ${counted(o.home, 'set')}`, ' quiet')}${o.noMain === null && button('main', `Use ${counted(o.main, 'set')}`)}`,
    };
  }
  return { title: `Needs you: ${targetTitle}`, text: sentence, buttons: html`${button('home', 'Keep it as it is', ' quiet')}<button class="btn">Check again</button>` };
}

export function checked(c: Chrome, k: Check): Html {
  const { link, main, home, plan } = k;
  const types = new Map(link.rows.map((r) => [r.rowId, r]));
  const homeType = (r: RowPlan) => types.get(r.rowId)?.targetType ?? '';
  const blocked = [...plan.blockers, ...k.refusals];
  const sides = (r: RowPlan) => [main.exercises[r.sourceIndex]!, home.exercises[r.targetIndex]!] as const;
  const differs = (r: RowPlan) => count(sides(r)[0]) !== count(sides(r)[1]) || !sameSpecials(...sides(r));
  const waiting = plan.rows.filter(pending);
  const proposed = plan.rows.flatMap((r) => (r.outcome.kind === 'propose' ? [{ ...r, outcome: r.outcome }] : []));
  const kept = plan.rows.filter((r) => r.outcome.kind === 'keep_home');
  const inDock = blocked.length === 0 && waiting.length === 1 && !k.operationId;

  const rows = [...plan.rows].sort((a, b) => a.sourceIndex - b.sourceIndex).map((r): Row => {
    // With one change the dock already says which sets come or go.
    const sentence = r.outcome.kind === 'propose' && proposed.length === 1 ? '' : say(r.outcome, ...sides(r), homeType(r));
    return {
      main: sides(r)[0], home: sides(r)[1],
      mainType: types.get(r.rowId)?.sourceType ?? '', homeType: homeType(r),
      to: r.outcome.kind === 'propose' && blocked.length === 0 ? r.outcome.to : undefined,
      tell: sentence === '' ? null : html`${pending(r) && html`<b>${r.outcome.kind === 'manual' ? 'Needs you' : 'Both changed'}: ${r.targetTitle}</b> `}${sentence}${!inDock && choose(r)}`,
    };
  });

  /** Answers given earlier travel along, so one doesn't undo another. */
  const earlier = plan.rows.map((r) => !pending(r) && k.choices[r.rowId] && html`<input type="hidden" name="choice:${r.rowId}" value="${k.choices[r.rowId]}">`);
  const choices = (inner: Html) => html`<form id="choices" method="post" action="/link/check"${busy(READING)}>${token(c)}${earlier}${inner}</form>`;
  const use = choices(html`<button class="btn${k.operationId && ' dark'}">Use these choices</button>`);

  let bottom: Html;
  let after: Html | null = null;
  if (blocked.length > 0) {
    bottom = dock('Mort stopped here and changed nothing', 'The reason is at the top. Fix it in Hevy and check again, or unlink and set up again.', checkAgain(c, 'Check again'), 'alert');
  } else if (inDock) {
    const one = askOne(waiting[0]!, say(waiting[0]!.outcome, ...sides(waiting[0]!), homeType(waiting[0]!)));
    bottom = dock(one.title, one.text, choices(one.buttons));
  } else if (k.operationId) {
    const first = proposed[0];
    const weight = first && oneWeight(working(sides(first)[1]));
    const [title, text] = proposed.length === 1 && first
      ? [`${first.targetTitle}: ${first.outcome.from} to ${first.outcome.to} sets`, `${moved(first.outcome, sides(first)[1], homeType(first)) || (weight == null ? '' : `${load(weight)} is kept.`)} Nothing else changes.`.trim()]
      : proposed.length > 1 ? [`${proposed.length} exercises change`, `Each one is marked above. ${proposed.some((r) => r.outcome.fromMain) ? 'Nothing' : 'Your weights are kept, and nothing'} else changes.`]
      : [kept.length === 1 ? `Keep ${kept[0]!.targetTitle} as it is?` : `Keep ${kept.length} exercises as they are?`, 'This doesn’t change anything in Hevy.'];
    bottom = dock(title, waiting.length ? `${text} ${counted(waiting.length, 'other exercise')} still ${waiting.length === 1 ? 'needs' : 'need'} you.` : text,
      html`${notNow}${post(c, `/op/${k.operationId}/apply`, proposed.length ? 'Apply change' : 'Confirm', proposed.length ? { busy: SAVING } : {})}`);
    if (waiting.length) after = html`<div class="memo"><h3>${counted(waiting.length, 'exercise')} ${waiting.length === 1 ? 'needs' : 'need'} you</h3><p>${LEAVE_OPEN}</p>${use}</div>`;
  } else if (waiting.length) {
    bottom = dock(`${waiting.length} exercises need you`, LEAVE_OPEN, use);
  } else if (plan.rows.some(differs)) {
    bottom = dock('Nothing to save, but the set counts differ', 'The exercises that differ are marked above.', checkAgain(c));
  } else {
    bottom = dock(`Your ${link.gymName} routine is up to date`, 'Both routines were just read from Hevy.', checkAgain(c));
  }

  return split(c, {
    main: main.title, home: home.title, gym: link.gymName, sub: link.gymName, rows, dock: bottom, leave: blocked.length > 0 || (!k.operationId && !waiting.length),
    before: blocked.length > 0 ? html`<div class="memo alert"><h3>Mort stopped here and changed nothing</h3>${list(blocked)}</div>` : null,
    after: html`${after}${plan.notices.length > 0 && html`<div class="memo"><h3>Also different in main</h3>${list(plan.notices)}</div>`}`,
  });
}

/** Names what `diffRoutine` compares, and nothing else. */
const checkedList = (kind: Operation['change']['kind']): Html => html`<details class="memo fold"><summary>Saved and checked: the details</summary>
<p>Mort read the routine back from Hevy, and these match what you approved: its name, ${kind === 'update' && 'folder, '}exercises and their order, supersets, sets, reps, weights, rest times and exercise notes.</p>
<p>Mort can’t see a note on the whole routine, so it didn’t check that.</p>
<p>In Hevy, open the Workout tab to find the routine.</p></details>`;

export interface Found { candidates: Routine[]; unreadable: UnreadableRoutine[] }

function unsure(c: Chrome, op: Operation, { candidates, unreadable }: Found): Html {
  const lost = op.change.kind === 'create' && candidates.length === 0 && op.status === 'uncertain';
  return html`<div class="memo"><h3>What Mort knows</h3>${op.detail.map((d) => html`<p>${d}</p>`)}<p>Mort doesn’t know yet whether this was saved, and won’t send it again until it does.</p>
${candidates.map((r) => html`<div class="found"><p><b>${r.title}</b><br>This new routine matches what Mort sent.</p>${post(c, `/op/${op.id}/check`, 'This is the new copy', { look: 'dark', busy: ['Reading it back', 'This takes a moment.'], fields: html`<input type="hidden" name="candidate" value="${r.id}">` })}</div>`)}
${unreadable.map((r) => html`<div class="found"><p><b>${nameOf(r)}</b><br>This routine is new, but Mort can’t read it, so it could be the copy. Look at it in Hevy.<br><small>${r.reason}</small></p></div>`)}
${lost && html`<div class="found"><p>If you’ve looked in Hevy and there is no new routine, you can go back to setup.</p>${post(c, `/op/${op.id}/abandon`, 'It isn’t in Hevy', { look: 'quiet' })}</div>`}</div>`;
}

/** The page for one change after it was sent, or refused, or found out of date. */
export function result(c: Chrome, op: Operation, link: Link | null, names: Names, changed: string[] = [], found: Found = { candidates: [], unreadable: [] }): Html {
  const { change } = op;
  const create = change.kind === 'create';
  const wrote = create || change.expected !== undefined;
  const gym = create ? change.gymName : link?.gymName ?? 'second gym';
  const head = create
    ? { main: mainTitle(change), home: change.title, gym }
    : { main: names.main ?? 'Main routine', home: change.expected?.title ?? names.home ?? `${gym} routine`, gym };
  const before = create ? createRows(change) : link ? lastConfirmed(link) : [];
  const show = (s: Pick<Screen, 'dock' | 'sub'> & Partial<Screen>) => split(c, { ...head, rows: before, leave: link !== null, ...s });
  const next = link ? checkAgain(c) : html`<a class="btn" href="/setup">Back to setup</a>`;
  const why = op.detail.join(' ');

  switch (op.status) {
    case 'verified': {
      if (!wrote) return show({ sub: gym, dock: dock('Confirmed', 'Nothing was changed in Hevy.', next) });
      if (create) {
        return show({ sub: gym, before: checkedList('create'), dock: dock(`${gym} routine created`, 'Mort read it back from Hevy, and it matches what you approved.', next, 'status', REFRESH) });
      }
      const rows = (change.nextRows ?? []).map((r): Row => ({
        main: r.source, home: r.target, mainType: r.sourceType, homeType: r.targetType, saved: changed.includes(r.rowId),
      }));
      const [one, ...more] = rows.filter((r) => r.saved);
      const weight = one ? oneWeight(working(one.home)) ?? null : null;
      return show({
        sub: gym, rows, before: checkedList('update'),
        dock: dock('Saved and checked', one && more.length === 0 ? `${one.home.title} now has ${counted(count(one.home), 'set')}${weight === null ? '' : ` at ${load(weight)}`}.` : `Your ${gym} routine now has what you approved.`, next, 'status', REFRESH),
      });
    }
    case 'stale':
      return show({ sub: create ? 'Not created' : `${gym}, last confirmed`, dock: dock('Nothing was saved', `${why} Look at the current version first.`, link ? next : html`<a class="btn" href="/setup">Start again</a>`) });
    case 'not_saved':
      return show({ sub: create ? 'Not created' : `${gym}, last confirmed`, dock: dock('Nothing was saved', why, next) });
    case 'mismatch':
      return show({
        sub: 'Not confirmed',
        before: html`<div class="memo alert"><h3>Hevy saved something, but it isn’t what you approved</h3>${list(op.detail)}<p>Open “${head.home}” in Hevy and look before training from it. Mort hasn’t marked this as confirmed.</p></div>`,
        dock: dock('Check this in Hevy', 'What Hevy saved is different. The list is at the top.', next, 'alert'),
      });
    case 'pending':
    case 'uncertain':
      return show({
        sub: 'Not confirmed yet', leave: false, before: unsure(c, op, found),
        dock: dock('Checking Hevy', 'Mort won’t send this again until it knows what happened.', post(c, `/op/${op.id}/check`, 'Check again', { look: found.candidates.length ? 'quiet' : '', busy: ['Checking Hevy', 'This takes a moment.'] })),
      });
    case 'ready':
      return message('Not applied yet', html`<p>Nothing was saved. Check for changes to see it again.</p>`, link ? checkAgain(c) : html`<a class="btn" href="/">Back</a>`);
  }
}
