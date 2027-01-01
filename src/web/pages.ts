import type { Outcome, RowPlan } from '../core/compare.ts';
import { REP_TYPES, isStraight } from '../core/content.ts';
import type { ExerciseTemplate, Routine, RoutineExercise, RoutineList, RoutineSet, UnreadableRoutine } from '../hevy/types.ts';
import type { Check } from '../service.ts';
import type { CreateChange, Link, Operation } from '../store.ts';
import { html } from './html.ts';
import type { Html } from './html.ts';
import { load } from './units.ts';

// Working markup for the live proof. The designed screens come later.
export const CSS = `
:root{color-scheme:light;--ink:#1d211c;--soft:#5b6158;--paper:#faf7f1;--card:#fff;--line:#ddd6c8;--green:#1f5a3c;--amber:#8a5200;--amber-bg:#fdf1da}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{max-width:40rem;margin:0 auto;padding:1rem;overflow-wrap:break-word}h1{font-size:1.4rem;line-height:1.25}h2{font-size:1.05rem;margin:1.5rem 0 .5rem}
a{color:var(--green)}ul{padding-left:1.2rem}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:.9rem;margin:.6rem 0}
.note{background:var(--amber-bg);border-color:var(--amber)}.note strong{color:var(--amber)}.soft{color:var(--soft)}
.n{font-variant-numeric:tabular-nums}button,.button{display:inline-block;min-height:44px;padding:.6rem 1rem;border-radius:8px;border:1px solid var(--green);background:var(--green);color:#fff;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
button.plain{background:transparent;color:var(--green)}input,select{font:inherit;min-height:44px;padding:.5rem;border:1px solid #8c8878;border-radius:8px;background:#fff;color:var(--ink);max-width:100%}
input[type=radio]{min-height:0;width:1.2rem;height:1.2rem;margin:0}label.pick{display:flex;gap:.6rem;align-items:center;min-height:44px}label.field{display:block;margin:.8rem 0}label.field input,label.field select{display:block;width:100%}
fieldset{border:1px solid var(--line);border-radius:10px;margin:1rem 0;padding:.5rem .9rem}:focus-visible{outline:3px solid #2b6cb0;outline-offset:2px}
.fixture{background:#7a1f1f;color:#fff;padding:.5rem 1rem;text-align:center;font-weight:700}form.inline{display:inline}`;

export interface Chrome {
  fixture: boolean;
  csrf: string;
  username: string | null;
}

export const page = (c: Chrome, title: string, body: Html): string =>
  '<!doctype html>' +
  html`<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${title} · Mort</title><link rel="stylesheet" href="/style.css"></head><body>
${c.fixture && html`<div class="fixture" role="note">FIXTURE. Simulated Hevy data. Nothing here touches a real account.</div>`}
<main><p class="soft"><a href="/">Mort</a>${c.username && html` · connected as ${c.username}`}</p>${body}</main></body></html>`.value;

const token = (c: Chrome) => html`<input type="hidden" name="csrf" value="${c.csrf}">`;

const post = (c: Chrome, action: string, label: string, plain = false, extra: Html | null = null) =>
  html`<form class="inline" method="post" action="${action}">${token(c)}${extra}<button${plain && html` class="plain"`}>${label}</button></form>`;

const reps = (s: RoutineSet) => {
  if (s.repRange) return `${s.repRange.start ?? '?'}–${s.repRange.end ?? '?'} reps`;
  return s.reps === null ? 'reps open' : `${s.reps} reps`;
};

function describe(e: RoutineExercise): string {
  const s = e.sets[0];
  if (s && isStraight(e)) return `${e.sets.length} × ${reps(s)}, ${load(s.weightKg)}`;
  return `${e.sets.length} sets, not all the same`;
}

export const connect = (hosted: boolean, problem: string | null): Html => html`
<h1>Keep your second gym routine up to date.</h1>
${problem && html`<div class="card note" role="alert"><strong>Not connected.</strong> ${problem}</div>`}
<p>Mort pairs your main Hevy routine with a copy for another gym. When you change the number of sets in the main one, Mort shows you the matching change and saves it only after you approve.</p>
<h2>What Hevy will ask you to allow</h2>
<ul><li>Read, create and edit routines and routine folders. Mort only creates one copy and edits that copy.</li>
<li>Read exercises and pinned notes, so you can pick a replacement.</li></ul>
<p class="soft">Hevy also shares your username and profile picture. Mort keeps your username, the connection and the two linked routines, encrypted.${hosted
    ? html` Mort runs on Cloudflare, which stores this for Mort. Nothing goes to anyone else.</p>
<p class="soft">Disconnecting deletes all of it from Mort at once. Cloudflare can still restore deleted data for up to 30 days. It stays encrypted.</p>
<p class="soft">Mort also keeps a technical log on Cloudflare for 7 days: what it asked Hevy, whether that worked, and things like the number of sets. It removes your sign-in details and your routines' names, weights and notes.`
    : ' Nothing goes to anyone else. Disconnecting deletes all of it.'}</p>
<p><a class="button" href="/auth/hevy/start">Connect Hevy</a></p>
<p class="soft">Mort is an independent companion for Hevy, not run by Hevy.</p>`;

const nameOf = (r: UnreadableRoutine) => r.title ?? 'A routine whose name Mort can\'t read';

export const chooseRoutine = ({ routines, unreadable }: RoutineList): Html => html`
<h1>Choose your main routine</h1>
${routines.length + unreadable.length === 0
    ? html`<div class="card"><p>You have no routines yet. In Hevy, open Workout, tap New Routine, add an exercise with three identical sets and save. Then refresh this page.</p></div>`
    : routines.map((r) => html`<div class="card"><strong>${r.title}</strong><br><span class="soft">${r.exercises.length} exercises</span><br><a href="/setup/${encodeURIComponent(r.id)}">Use this routine</a></div>`)}
${unreadable.map((r) => html`<div class="card note"><strong>Unavailable: ${nameOf(r)}</strong><br>Hevy's data for this routine isn't in the format Mort expects.<br><span class="soft">${r.reason}</span></div>`)}
<p><a href="/setup">Refresh</a></p>`;

export interface SetupForm {
  gym: string;
  row: number;
  q: string;
}

export const setup = (c: Chrome, r: Routine, f: SetupForm, found: ExerciseTemplate[]): Html => html`
<h1>${r.title}</h1>
<form method="get" action="/setup/${encodeURIComponent(r.id)}">
<label class="field">Name of the second gym<input name="gym" maxlength="40" required value="${f.gym}"></label>
<fieldset><legend>Which exercise do you swap there?</legend>
${r.exercises.map((e, i) => html`<label class="pick"><input type="radio" name="row" value="${i}"${i === f.row && html` checked`}><span>${e.title}<br><span class="soft n">${describe(e)}</span></span></label>`)}
</fieldset>
<label class="field">Search for the replacement<input name="q" type="search" required value="${f.q}"></label>
<button class="plain">Search exercises</button></form>
${f.q && html`<form method="post" action="/setup/${encodeURIComponent(r.id)}">${token(c)}
<input type="hidden" name="gym" value="${f.gym}"><input type="hidden" name="row" value="${f.row}">
<fieldset><legend>Replace ${r.exercises[f.row]?.title} with</legend>
${found.length === 0 && html`<p>No exercise counted in reps matches “${f.q}”.</p>`}
${found.map((t) => html`<label class="pick"><input type="radio" name="template" value="${t.id}" required><span>${t.title}${t.isCustom && ' (custom)'}</span></label>`)}</fieldset>
<label class="field">Weight you use there<input name="weight" inputmode="decimal" autocomplete="off" placeholder="Leave empty if you don't want to set one"></label>
<label class="field">Unit<select name="unit"><option value="kg">kg</option><option value="lb">lb</option></select></label>
<button>Review ${f.gym || 'second gym'} routine</button></form>`}`;

export const findTemplates = (all: ExerciseTemplate[], q: string): ExerciseTemplate[] => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return all
    .filter((t) => REP_TYPES.includes(t.type) && words.every((w) => t.title.toLowerCase().includes(w)))
    .slice(0, 30);
};

const list = (items: string[]) => items.length > 0 && html`<ul>${items.map((i) => html`<li>${i}</li>`)}</ul>`;

export const reviewCreate = (c: Chrome, op: Operation, change: CreateChange): Html => html`
<h1>Create “${change.title}”?</h1>
<p>This adds one new routine to your Hevy account. Your main routine isn't changed.</p>
${change.exercises.map((e, i) => html`<div class="card">${change.swapped.includes(i)
    ? html`<strong>${change.sourceExercises[i]?.title} → ${e.title}</strong>`
    : html`<strong>${e.title}</strong> <span class="soft">same as main</span>`}<br><span class="n">${describe(e)}</span></div>`)}
${change.dropped.length > 0 && html`<div class="card note"><strong>Not copied</strong>${list(change.dropped)}</div>`}
<p>${post(c, `/op/${op.id}/apply`, `Create ${change.gymName} routine`)} <a href="/setup/${encodeURIComponent(change.sourceId)}">Go back</a></p>`;

function rowLine(r: RowPlan, o: Outcome, main: number, home: number): Html {
  const name = r.swapped ? `${r.targetTitle} (for ${r.sourceTitle})` : r.targetTitle;
  switch (o.kind) {
    case 'propose':
      return html`<div class="card"><strong>${name} · <span class="n">${o.from} → ${o.to}</span> working sets · ${load(r.weightKg)} kept</strong></div>`;
    case 'converged':
      return html`<div class="card"><strong>${name}</strong><br>Both routines already match.</div>`;
    case 'keep_home':
      return html`<div class="card"><strong>${name}</strong><br>Stays as it is.</div>`;
    case 'kept_local':
      return html`<div class="card"><strong>${name}</strong><br>You changed this one here only, so it stays at <span class="n">${home}</span> sets. Main has <span class="n">${main}</span>.</div>`;
    case 'manual':
      return html`<div class="card note"><strong>Needs you: ${name}</strong><br>${o.reason} You can change it in Hevy.
<label class="pick"><input type="checkbox" name="choice:${r.rowId}" value="home">Keep it as it is</label></div>`;
    case 'conflict':
      return html`<fieldset class="note"><legend><strong>Both changed: ${name}</strong></legend>
<p class="n">Before: main ${o.priorMain}, here ${o.priorHome}. Now: main ${o.main}, here ${o.home}.</p>
${o.canUseMain && html`<label class="pick"><input type="radio" name="choice:${r.rowId}" value="main">Use ${o.main} sets</label>`}
<label class="pick"><input type="radio" name="choice:${r.rowId}" value="home">Keep ${o.home} sets</label></fieldset>`;
    case 'unchanged':
      // Only shown when the counts differ, and that only happens after the lifter chose to keep home.
      return html`<div class="card"><strong>${name}</strong><br>You chose to keep this one at <span class="n">${home}</span> sets. Main has <span class="n">${main}</span>.</div>`;
  }
}

export const linked = (c: Chrome, l: Link): Html => html`
<h1>${l.gymName} routine</h1>
<p>Last confirmed:</p>
${l.rows.map((r) => html`<div class="card"><strong>${r.swapped ? `${r.source.title} → ${r.target.title}` : r.target.title}</strong><br><span class="n">Main ${describe(r.source)}<br>${l.gymName} ${describe(r.target)}</span></div>`)}
<p>${post(c, '/link/check', 'Check for changes')}</p>
<p class="soft">${post(c, '/link/unlink', 'Unlink', true)} ${post(c, '/disconnect', 'Disconnect and delete my data', true)}</p>`;

export function checked(c: Chrome, k: Check): Html {
  const mainSets = (r: RowPlan) => k.main.exercises[r.sourceIndex]!.sets.length;
  const homeSets = (r: RowPlan) => k.home.exercises[r.targetIndex]!.sets.length;
  const countsDiffer = (r: RowPlan) => mainSets(r) !== homeSets(r);
  const shown = k.plan.rows.filter((r) => r.outcome.kind !== 'unchanged' || countsDiffer(r));
  const needsChoice = shown.some((r) => r.outcome.kind === 'conflict' || r.outcome.kind === 'manual');
  const writes = shown.some((r) => r.outcome.kind === 'propose');
  const blocked = [...k.plan.blockers, ...k.refusals];
  const quiet = !needsChoice && !k.operationId && blocked.length === 0;
  const title = !quiet ? `Changes for ${k.home.title}`
    : shown.some(countsDiffer) ? 'Nothing to save, but the set counts differ'
    : `Your ${k.link.gymName} routine is up to date`;
  return html`
<h1>${title}</h1>
<p class="soft">Mort just read both routines from Hevy.</p>
${blocked.length > 0 && html`<div class="card note" role="alert"><strong>Mort stopped here and changed nothing.</strong>${list(blocked)}<p>Fix this in Hevy and check again, or unlink and set up again.</p></div>`}
<form method="post" action="/link/check">${token(c)}
${shown.map((r) => rowLine(r, r.outcome, mainSets(r), homeSets(r)))}
${shown.map((r) => r.outcome.kind !== 'conflict' && r.outcome.kind !== 'manual' && k.choices[r.rowId]
    && html`<input type="hidden" name="choice:${r.rowId}" value="${k.choices[r.rowId]}">`)}
${needsChoice && html`<p><button class="plain">Use these choices</button></p>`}</form>
${k.plan.notices.length > 0 && html`<div class="card"><strong>Also different in main</strong>${list(k.plan.notices)}</div>`}
${k.operationId && html`<p>${writes ? `This edits “${k.home.title}” and nothing else.` : 'This doesn\'t change anything in Hevy.'}</p>
<p>${post(c, `/op/${k.operationId}/apply`, writes ? 'Apply change' : 'Confirm')}</p>`}
<p><a href="/link">Back</a></p>`;
}

/** Names what `diffRoutine` compares, and nothing else. */
const checkedList = (kind: Operation['change']['kind']): Html => html`
<p>Mort read the routine back from Hevy, and these match what you approved: its name, ${kind === 'update' && 'folder, '}exercises and their order, supersets, sets, reps, weights, rest times and exercise notes.</p>
<p>Mort can't see a note on the whole routine, so it didn't check that.</p>
<p>In Hevy, open the Workout tab to find the routine.</p>`;

export const result = (c: Chrome, op: Operation, link: Link | null, candidates: Routine[], unreadable: UnreadableRoutine[] = []): Html => {
  const name = op.change.kind === 'create' ? op.change.title : (link?.gymName ?? 'second gym') + ' routine';
  const why = list(op.detail);
  const wrote = op.change.kind === 'create' || op.change.expected !== undefined;
  switch (op.status) {
    case 'verified':
      return html`<h1 role="status">${wrote ? `Saved and checked: ${name}` : 'Confirmed'}</h1>
${wrote ? checkedList(op.change.kind) : html`<p>Nothing was changed in Hevy.</p>`}
${wrote && html`<p>Refresh Hevy before you edit this routine there. A page that was already open can overwrite this change.</p>`}
<p><a class="button" href="/link">Done</a></p>`;
    case 'stale':
      return html`<h1 role="status">Nothing was saved</h1>${why}<p>Review the current version before you apply anything.</p>
<p>${link ? post(c, '/link/check', 'Check for changes') : html`<a class="button" href="/setup">Start again</a>`}</p>`;
    case 'not_saved':
      return html`<h1 role="status">Nothing was saved</h1>${why}<p>${link ? post(c, '/link/check', 'Check for changes') : html`<a class="button" href="/setup">Back to setup</a>`}</p>`;
    case 'mismatch':
      return html`<h1 role="alert">Check this in Hevy</h1><p>Hevy saved something, but it isn't what you approved:</p>${why}
<p>Open “${name}” in Hevy and look before training from it. Mort hasn't marked this as confirmed.</p><p><a href="/">Back</a></p>`;
    case 'pending':
    case 'uncertain':
      return html`<h1 role="status">Checking Hevy</h1>${why}<p>Mort doesn't know yet whether this was saved, and won't send it again until it does.</p>
${candidates.map((r) => html`<div class="card"><strong>${r.title}</strong><br>This new routine matches what Mort sent.<br>
${post(c, `/op/${op.id}/check`, 'This is the new copy', false, html`<input type="hidden" name="candidate" value="${r.id}">`)}</div>`)}
${unreadable.map((r) => html`<div class="card note"><strong>${nameOf(r)}</strong><br>This routine is new, but Mort can't read it, so it could be the copy. Look at it in Hevy.<br><span class="soft">${r.reason}</span></div>`)}
<p>${post(c, `/op/${op.id}/check`, 'Check again', candidates.length > 0)}</p>
${op.change.kind === 'create' && candidates.length === 0 && op.status === 'uncertain' && html`<p>If you've looked in Hevy and there is no new routine, you can go back to setup.</p><p>${post(c, `/op/${op.id}/abandon`, 'It isn\'t in Hevy', true)}</p>`}`;
    case 'ready':
      return html`<h1>Not applied yet</h1><p><a href="/">Back</a></p>`;
  }
};

export const failure = (title: string, lines: string[]): Html => html`
<h1 role="alert">${title}</h1>${list(lines)}<p><a class="button" href="/">Go back</a></p>`;

export const reconnect = (title: string, gym: string | null, said: string): Html => html`
<h1 role="alert">${title}</h1><p>Mort no longer has access to your Hevy account.${said && ` Hevy said: “${said}”`}</p>
${gym && html`<p>Your linked ${gym} routine is kept. Connect again to carry on where you left off.</p>`}
<p><a class="button" href="/auth/hevy/start">Connect Hevy</a></p>`;
