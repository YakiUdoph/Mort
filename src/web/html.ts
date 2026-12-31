export class Html {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
}

type Part = Html | string | number | null | undefined | false | Part[];

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function render(p: Part): string {
  if (p instanceof Html) return p.value;
  if (Array.isArray(p)) return p.map(render).join('');
  if (p === null || p === undefined || p === false) return '';
  return String(p).replace(/[&<>"']/g, (c) => ESC[c]!);
}

/** Everything interpolated is escaped unless it is already Html. */
export const html = (s: TemplateStringsArray, ...parts: Part[]): Html =>
  new Html(s.reduce((out, chunk, i) => out + chunk + (i < parts.length ? render(parts[i]) : ''), ''));
