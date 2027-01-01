/** Looks at every file Git would publish, and at history, for private material and local secrets. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 });
const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean);
let history: string[] = [];
let historyText = '';
try {
  history = git('log', '--all', '--name-only', '--format=').split('\n').filter(Boolean);
  historyText = git('log', '--all', '-p', '--format=');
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
for (const [where, text] of [...files.filter((f) => existsSync(f)).map((f) => [f, readFileSync(f, 'utf8')] as const), ['Git history', historyText] as const]) {
  for (const n of needles) if (text.includes(n.text)) problems.push(`${where} contains ${n.label}`);
}
console.log(`${files.length} publishable files, ${history.length} history entries, ${needles.length} private strings checked.`);
console.log(problems.length ? `STOP\n- ${[...new Set(problems)].join('\n- ')}` : 'Nothing private found.');
process.exitCode = problems.length ? 1 : 0;
