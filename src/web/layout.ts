import { html } from './html.ts';
import type { Html } from './html.ts';

/** What every page needs to know about the visitor. */
export interface Chrome {
  fixture: boolean;
  hosted: boolean;
  csrf: string;
  username: string | null;
  signedIn: boolean;
  linked: boolean;
  /** Address of the picture for an exercise. */
  pic: (templateId: string) => string;
}

export const SIGN_IN = html`<a class="btn" href="/auth/hevy/start">Connect Hevy</a>`;

const how = (c: Chrome) => (c.signedIn ? '/welcome#how' : '/#how');
const nav = (c: Chrome, here: string) => html`<a href="${how(c)}">How it works</a>
<a href="/link"${here === 'routine' && html` aria-current="page"`}>My routine</a>
<a href="/about"${here === 'about' && html` aria-current="page"`}>About</a>`;

export const page = (c: Chrome, title: string, body: Html, here = ''): string =>
  '<!doctype html>' +
  html`<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#412229">
<title>${title} · Mort</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="preload" href="/archivo.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/mort.css"><script src="/mort.js" defer></script></head><body>
${c.fixture && html`<div class="fixture" role="note">FIXTURE. Simulated Hevy data, no real account.</div>`}
<a class="skip" href="#main">Skip to content</a>
<header class="bar">
<a class="logo" href="/" aria-label="Mort, home"><svg viewBox="0 0 40 40" aria-hidden="true"><path class="l" d="M20 1a19 19 0 0 0 0 38z"/><path class="r" d="M20 1a19 19 0 0 1 0 38z"/><circle class="h" cx="20" cy="20" r="5.5"/></svg><b>Mort</b></a>
<nav aria-label="Main">${nav(c, here)}</nav>
${!c.linked && html`<a class="btn small" href="/setup">Link a gym</a>`}
<details class="menu" id="menu"><summary aria-label="Menu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M4 16h16"/></svg></summary><nav aria-label="Menu">${nav(c, here)}</nav></details>
</header>
<main id="main" tabindex="-1">${body}</main>
<footer><div class="wrap"><p>Mort is an independent companion for Hevy, not run or endorsed by Hevy.</p>
<nav aria-label="Footer"><a href="${how(c)}">How it works</a><a href="/link">My routine</a><a href="/about">About and privacy</a><a href="https://github.com/YakiUdoph/Mort">Code</a></nav>
${c.username && html`<p class="soft">Connected to Hevy as ${c.username}.</p>`}</div></footer></body></html>`.value;

export interface PostOptions {
  /** Extra classes for the button. */
  look?: string;
  /** What the dock says while the answer is on its way: a title and a line. */
  busy?: readonly [string, string];
  fields?: Html | null;
}

export const token = (c: Chrome) => html`<input type="hidden" name="csrf" value="${c.csrf}">`;

export const busy = (text?: readonly [string, string]) => text && html` data-busy="${text.join('|')}"`;

export const post = (c: Chrome, action: string, label: string, o: PostOptions = {}) =>
  html`<form method="post" action="${action}"${busy(o.busy)}>${token(c)}${o.fields}<button class="btn${o.look && ` ${o.look}`}">${label}</button></form>`;

export const READING = ['Reading both routines', 'This takes a moment.'] as const;

export const list = (items: string[]) => items.length > 0 && html`<ul>${items.map((i) => html`<li>${i}</li>`)}</ul>`;

/** A page with one message, in the style of the notes on the welcome page. */
export const message = (title: string, body: Html | null, actions: Html): Html => html`
<section class="studio dark"><div class="studio-bg" aria-hidden="true"></div><div class="wrap"><div class="pane word">
<h1 role="alert">${title}</h1>${body}<div class="acts">${actions}</div></div></div></section>`;

export const failure = (title: string, lines: string[]): Html =>
  message(title, html`${lines.map((l) => html`<p>${l}</p>`)}`, html`<a class="btn" href="/">Go back</a>`);

export const reconnect = (title: string, gym: string | null, said: string): Html =>
  message(title, html`<p>Mort no longer has access to your Hevy account.${said && ` Hevy said: “${said}”`}</p>
${gym && html`<p>Your linked ${gym} routine is kept. Connect again to carry on where you left off.</p>`}`, SIGN_IN);
