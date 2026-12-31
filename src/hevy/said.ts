/**
 * Hevy's own words from an error answer. They can repeat what Mort sent, so tokens are always taken
 * out, and routine contents are taken out as well before anything is logged. Remove first and cut
 * last: a cut could leave half a value that no longer matches.
 */
const MAX = 200;
const GONE = '[removed]';

const cut = (s: string) => {
  const chars = [...s];
  return chars.length > MAX ? `${chars.slice(0, MAX - 1).join('')}…` : s;
};

function words(body: unknown): string {
  let parts = [body];
  if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
    const { error, message } = body as { error?: unknown; message?: unknown };
    const named = [error, message].filter((v) => v !== undefined && v !== null && v !== '');
    if (named.length) parts = named;
  }
  const text = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p) ?? '')).join(': ');
  // An HTML error page or an empty object is not a message.
  return /^\s*<|^(\{\}|\[\])$/.test(text) ? '' : text.normalize('NFC').replace(/[\s\p{Cc}]+/gu, ' ').trim();
}

function withoutTokens(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s) out = out.replaceAll(s, GONE);
  // Long runs with a digit look like tokens or IDs, even ones Mort doesn't hold.
  return out.replace(/[\w+=~-]{20,}/g, (run) => (/\d/.test(run) ? GONE : run));
}

// In order: a position such as `sets[1]` or `sets.1`, a word, a number, an emoji.
const TOKEN = /(?<at>(?<=[a-z_]\[)\d+(?=\])|(?<=[a-z_\]]\.)\d+(?![.,]?\d))|[\p{L}\p{M}\p{N}]*\p{L}[\p{L}\p{M}\p{N}]*|\p{N}+(?:[.,]\p{N}+)?|[\p{So}\p{Sk}\p{M}\u200d]+/gu;
const same = (token: string) => {
  const n = Number(token.replace(',', '.'));
  return Number.isNaN(n) ? token.toLowerCase() : String(n);
};
const tokens = (s: string) => (s.normalize('NFC').match(TOKEN) ?? []).map(same);

function collect(v: unknown, fields: Set<string>, values: Set<string>) {
  if (typeof v === 'string' || typeof v === 'number') for (const t of tokens(String(v))) values.add(t);
  else if (Array.isArray(v)) for (const x of v) collect(x, fields, values);
  else if (typeof v === 'object' && v !== null) {
    for (const [k, x] of Object.entries(v)) {
      for (const t of tokens(k.replaceAll('_', ' '))) fields.add(t);
      if (k !== 'type') collect(x, fields, values);
    }
  }
}

/** Word by word, so a shortened or reworded echo goes too. Field names and positions stay readable. */
function withoutContents(text: string, sent: unknown): string {
  const fields = new Set<string>();
  const values = new Set<string>();
  collect(sent, fields, values);
  return text
    // Hevy may quote something it knows and Mort didn't send. Only quoted field names are safe.
    .replace(/(?<![\p{L}\p{N}])["'“‘`]([^"'”’`]*)["'”’`](?![\p{L}\p{N}])/gu, (all, inner: string) => (/^[a-z0-9_.[\]]*$/.test(inner) ? all : GONE))
    .replace(TOKEN, (token, ...rest) => {
      const { at } = rest.at(-1) as { at?: string };
      const t = same(token);
      return at === undefined && values.has(t) && !fields.has(t) ? GONE : token;
    })
    .replace(/\[removed\](?:[\s\p{P}]*?\[removed\])+/gu, GONE);
}

/** For the lifter's own page. */
export const forPage = (body: unknown, secrets: string[]): string => cut(withoutTokens(words(body), secrets));

/** For the evidence log. `sent` is everything about the routine that Mort knows. */
export const forLog = (body: unknown, secrets: string[], sent?: unknown): string =>
  cut(withoutContents(withoutTokens(words(body), secrets), sent));
