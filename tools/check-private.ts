/** Looks at every file Git would publish, and at history, for private material, local secrets and email addresses. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 });
const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean);
let history: string[] = [];
let historyText = '';
let authors: string[] = [];
try {
  history = git('log', '--all', '--name-only', '--format=').split('\n').filter(Boolean);
  historyText = git('log', '--all', '-p', '--format=%B');
  authors = [...new Set(git('log', '--all', '--format=%ae%n%ce').split('\n').filter(Boolean))];
} catch {
  // No commits yet.
}

const problems: string[] = [];
const forbidden = /^(private\/|data\/|\.wrangler\/|\.dev\.vars|\.env$|\.env\.(?!example$)|.*\.(sqlite|db)(-|$))/;
for (const f of new Set([...files, ...history])) if (forbidden.test(f)) problems.push(`${f} must not be in Git`);

const needles: { label: string; text: string }[] = [];
if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = /^(\w*(?:SECRET|KEY|CLIENT_ID)\w*)=(.{8,})$/.exec(line.trim());
    if (m) needles.push({ label: `.env ${m[1]}`, text: m[2]! });
  }
}
for (const f of existsSync('private') ? readdirSync('private') : []) {
  if (!/\.(txt|md)$/.test(f)) continue;
  // Distinctive prose only. Short lines and headings are common words.
  const lines = readFileSync(`private/${f}`, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l.length > 60 && !l.startsWith('<'));
  for (const l of new Set(lines)) needles.push({ label: 'text from a private file', text: l });
}
/** The owner's public contact address, and no other. Commits are signed with GitHub's no-reply address. */
const PUBLIC_EMAIL = 'justremotegigs@gmail.com';
const emails = (text: string) => new Set(text.match(/[\w.%+-]+@[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}/gi) ?? []);
// The address itself isn't printed, because this output gets copied.
for (const a of authors) if (!/^[\w+-]+@users\.noreply\.github\.com$/.test(a)) problems.push('A commit is signed with an email address that isn\'t GitHub\'s no-reply one');
for (const [where, text] of [...files.filter((f) => existsSync(f)).map((f) => [f, readFileSync(f, 'utf8')] as const), ['Git history', historyText] as const]) {
  for (const n of needles) if (text.includes(n.text)) problems.push(`${where} contains ${n.label}`);
  for (const e of emails(text)) if (e !== PUBLIC_EMAIL) problems.push(`${where} contains an email address that isn't the public one`);
}
console.log(`${files.length} publishable files, ${history.length} history entries, ${needles.length} private strings checked.`);
console.log(problems.length ? `STOP\n- ${[...new Set(problems)].join('\n- ')}` : 'Nothing private found.');
process.exitCode = problems.length ? 1 : 0;
