import { html } from './html.ts';
import type { Html } from './html.ts';
import { SIGN_IN } from './layout.ts';
import type { Chrome } from './layout.ts';
import { plates } from './parts.ts';

const pic = (name: string) => html`<img src="/img/${name}.webp" alt="" draggable="false">`;

const lift = (name: string, picture: string, kg: number) => html`<div class="lift"><p class="eg">Example</p><h3>${name}</h3>${pic(picture)}<p class="kg n">${kg}<small>kg</small></p></div>`;
/** One state of the example. All of them are on the page, and `data-step` on the stage picks one. */
const step = (n: number, sets: Html, text: string, next: Html | null = null) =>
  html`<div class="row s${n}"><span>${sets}<span class="count">${text}</span></span>${next}</div>`;
const go = (n: number, label: string, look = '') => html`<a class="btn ${look}" href="?example=${n}" data-step="${n}">${label}</a>`;

/** `example` is the step of the demo: 0 as it starts, 1 a set added, 2 applied. */
export const welcome = (c: Chrome, example: number): Html => html`
<section class="stage" id="stage" data-step="${example}" aria-label="Example with two gyms. Nothing here is from Hevy.">
<div class="room home">
<picture><source media="(max-aspect-ratio: 19/20)" srcset="/img/home-tall.webp"><img class="bg" src="/img/home.webp" alt="A bright home gym with curtains, a cream bench and dumbbells" draggable="false"></picture>
<div class="say"><p class="big-say">Mort carries it home.</p><p class="why">Your home exercise and your 14&nbsp;kg stay put.</p></div>
<div class="pane p-home" aria-live="polite">${lift('Bench Press (Dumbbell)', 'pair', 14)}
${step(0, plates(3), '3 sets')}${step(1, plates(3, { ask: 1 }), '3 to 4 sets, 14\u00a0kg kept', go(2, 'Apply change', 'dark'))}${step(2, plates(4, { fresh: 1 }), 'Saved and checked')}</div>
</div>
<div class="room main">
<picture><source media="(max-aspect-ratio: 19/20)" srcset="/img/main-tall.webp"><img class="bg" src="/img/main.webp" alt="A dark velvet purple gym with a barbell on a bench press rack" draggable="false"></picture>
<div class="say"><h1 class="big-say">Change your plan here.</h1><p class="why">Add a set at your main gym, the way you already do in Hevy.</p></div>
<div class="pane p-main">${lift('Bench Press (Barbell)', 'barbell', 40)}
${step(0, plates(3), '3 sets', go(1, 'Add a set'))}${step(1, plates(4, { fresh: 1 }), '4 sets')}${step(2, plates(4), '4 sets', go(0, 'Start over', 'quiet'))}</div>
</div>
<div class="seam"><label class="vh" for="seam">Slide between main gym and home</label><input id="seam" type="range" min="4" max="96" value="50" step="1" autocomplete="off">
<span class="grip" aria-hidden="true"><svg viewBox="0 0 48 48"><path d="M19 15l-9 9 9 9M29 15l9 9-9 9"/></svg></span></div>
</section>

<section class="carry" id="how"><div class="wrap">
<h2>Sets go across. <span>The rest stays yours.</span></h2>
<div class="carry-pic"><figure>${pic('barbell')}<figcaption>Main gym, 40&nbsp;kg</figcaption></figure>
<div class="carry-sets">${plates(4)}<span>4 sets</span></div>
<figure>${pic('pair')}<figcaption>Home, 14&nbsp;kg each</figcaption></figure></div>
<div class="two"><div><h3>Goes across</h3><p>You go from 3 sets to 4 at your main gym. Mort shows you the same change for home and waits for your yes.</p></div>
<div><h3>Stays as you left it</h3><p>Your home exercise, the weight and reps of the sets you already have, your exercise notes and your rest times.</p></div></div>
</div></section>

<section class="steps"><div class="wrap"><h2>Set it up once.</h2><ol>
<li><span class="disc">${pic('kettlebell')}</span><h3>Pick your main routine</h3><p>Connect Hevy and choose the routine you follow at your main gym.</p></li>
<li><span class="disc">${pic('band')}</span><h3>Swap what you can’t do at home</h3><p>Choose the exercise you do there instead, and the weight you use.</p></li>
<li><span class="disc">${pic('wheel')}</span><h3>Say yes to each change</h3><p>Mort only saves after you approve, then reads it back from Hevy to check.</p></li>
</ol></div></section>

<section class="stops"><div class="wrap"><h2>If something looks off, Mort stops.</h2><div class="notes">
<article class="pane"><h3>Nothing was saved</h3><p>One of the routines changed after this preview. Look at the current version first.</p></article>
<article class="pane"><h3>Needs you: Bench Press</h3><p>Your reps here are different from main, so Mort can’t tell how many a new set should have.</p></article>
<article class="pane"><h3>Connect Hevy again</h3><p>Mort no longer has access. Your linked routine is kept.</p></article></div>
${c.linked ? html`<a class="btn" href="/link">Open my routine</a>` : html`<a class="btn" href="/setup">Link my second gym</a>`}</div></section>`;

const asks = html`<ul><li>Read, create and edit routines and routine folders. Mort only creates one copy and edits that copy.</li>
<li>Read exercises and pinned notes, so you can pick a replacement.</li></ul>`;

/** The one address that is meant to be public. `check:private` allows no other. */
const CONTACT = 'justremotegigs@gmail.com';

/**
 * The one place this text lives. The About page and the connect page both show all of it.
 * OWNER REVIEW PENDING: the contact line, the age and the reason for using the data were drafted on 1 January 2027.
 */
const privacy = (hosted: boolean) => html`<p>Mort uses your Hevy data because you ask it to when you connect. You can stop that at any time by disconnecting.</p>
<p>Hevy also shares your username and profile picture. Mort keeps your username, the connection and the two linked routines, encrypted.${hosted
  ? html` Mort runs on Cloudflare, which stores this for Mort. Nothing goes to anyone else.</p>
<p>Disconnecting deletes all of it from Mort at once. Cloudflare can still restore deleted data for up to 30 days. It stays encrypted.</p>
<p>Mort also keeps a technical log on Cloudflare for 7 days: what it asked Hevy, whether that worked, and things like the number of sets. It removes your sign-in details and your routines' names, weights and notes.`
  : ' Nothing goes to anyone else. Disconnecting deletes all of it.'}</p>
<p>Mort is for people aged 16 and over. Questions about your data: <a href="mailto:${CONTACT}">${CONTACT}</a></p>`;

export const connect = (c: Chrome, problem: string | null): Html => html`
<section class="studio dark"><div class="studio-bg" aria-hidden="true"></div><div class="wrap">
<h1>Connect Hevy to link your second gym.</h1>
${problem && html`<div class="memo alert" role="alert"><h2>Not connected</h2><p>${problem}</p></div>`}
<p class="start">${SIGN_IN}</p>
<div class="facts"><div class="pane"><h2>What Hevy will ask you to allow</h2>${asks}</div><div class="pane"><h2>What Mort keeps</h2>${privacy(c.hosted)}</div></div>
</div></section>`;

export const about = (c: Chrome): Html => html`
<section class="about"><div class="wrap"><h1>Made for people who train in two places.</h1>
<p class="lead">Your main gym has the rack. Home has the dumbbells. Keeping both routines in step by hand is easy to forget, so Mort does the remembering and leaves the decisions to you.</p>
<div class="about-grid"><div><h2>What Hevy will ask you to allow</h2>${asks}</div>
<div id="privacy"><h2>What Mort keeps</h2>${privacy(c.hosted)}</div>
<div><h2>What Mort can’t do yet</h2><ul><li>It links one pair of routines.</li><li>It only adds or removes working sets at the end. Changed reps, weights and rest times are left to you.</li><li>It copies the weight of a new set only if you didn’t swap the exercise and your copy matches main up to that set. Otherwise the new set gets the weight you use here, or Mort asks.</li><li>It never changes warm-ups after the copy is made, and a swapped exercise starts without them.</li><li>It leaves drop sets and failure sets to you.</li><li>It uses one weight for all sets of a swapped exercise.</li><li>It can’t see a note written on the whole routine.</li></ul></div></div>
</div></section>`;
