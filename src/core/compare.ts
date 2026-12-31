import type { Routine, RoutineExercise } from '../hevy/types.ts';
import { REP_TYPES, isStraight, sameExercise, sameRx, sameRxList } from './content.ts';

/** One exercise pairing the lifter confirmed, with both sides as last confirmed. */
export interface LinkRow {
  rowId: string;
  swapped: boolean;
  sourceType: string;
  targetType: string;
  source: RoutineExercise;
  target: RoutineExercise;
}

export type Choice = 'main' | 'home';
export type Choices = Record<string, Choice>;

export type Outcome =
  | { kind: 'unchanged' }
  | { kind: 'propose'; from: number; to: number }
  /** Both sides already agree. Nothing to write, only the baseline moves. */
  | { kind: 'converged' }
  /** Changed at home only. It stays as the lifter left it. */
  | { kind: 'kept_local'; main: number; home: number }
  | { kind: 'conflict'; priorMain: number; priorHome: number; main: number; home: number; canUseMain: boolean }
  /** Mort will not make this change. The lifter can make it in Hevy, or keep home as it is. */
  | { kind: 'manual'; reason: string }
  /** The lifter chose to leave home as it is. */
  | { kind: 'keep_home' };

export interface RowPlan {
  rowId: string;
  sourceTitle: string;
  targetTitle: string;
  swapped: boolean;
  weightKg: number | null;
  sourceIndex: number;
  targetIndex: number;
  outcome: Outcome;
}

export interface Plan {
  rows: RowPlan[];
  /** Identity problems. Any of these stops every write to the linked routine. */
  blockers: string[];
  /** Things that changed but that Mort does not copy. */
  notices: string[];
}

interface Sides {
  matched: Map<string, number>;
  added: number[];
  problems: string[];
  reordered: boolean;
}

/**
 * Hevy gives exercises no stable ID. A row is recognised by its exercise template when that
 * template appears once before and once now. Repeated templates are only accepted when every
 * copy is untouched and in the same order, because otherwise we cannot tell which one moved.
 */
function match(side: 'main' | 'home', rows: { rowId: string; was: RoutineExercise }[], now: RoutineExercise[]): Sides {
  const matched = new Map<string, number>();
  const added: number[] = [];
  const problems: string[] = [];
  const templates = new Set([...rows.map((r) => r.was.templateId), ...now.map((e) => e.templateId)]);
  for (const t of templates) {
    const before = rows.filter((r) => r.was.templateId === t);
    const after = now.flatMap((e, i) => (e.templateId === t ? [i] : []));
    const title = before[0]?.was.title ?? '';
    if (before.length === 0) added.push(...after);
    else if (after.length === 0) problems.push(`${title} is no longer in your ${side} routine.`);
    else if (before.length === 1 && after.length === 1) matched.set(before[0]!.rowId, after[0]!);
    else if (before.length === after.length && before.every((r, k) => sameExercise(r.was, now[after[k]!]!))) {
      before.forEach((r, k) => matched.set(r.rowId, after[k]!));
    } else {
      problems.push(`${title} appears more than once in your ${side} routine, so Mort can't tell which one changed.`);
    }
  }
  const order = rows.flatMap((r) => matched.get(r.rowId) ?? []);
  return { matched, added, problems, reordered: order.some((v, i) => i > 0 && v < order[i - 1]!) };
}

function compareRow(row: LinkRow, main: RoutineExercise, home: RoutineExercise, choice?: Choice): Outcome {
  const { source: mainWas, target: homeWas } = row;
  const [m0, m1, h0, h1] = [mainWas.sets.length, main.sets.length, homeWas.sets.length, home.sets.length];
  const manual = (reason: string): Outcome => (choice === 'home' ? { kind: 'keep_home' } : { kind: 'manual', reason });

  if (sameRxList(mainWas.sets, main.sets)) {
    return h0 === h1 ? { kind: 'unchanged' } : { kind: 'kept_local', main: m1, home: h1 };
  }
  // The lifter already made the same change by hand.
  if (sameRxList(main.sets, home.sets)) return { kind: 'converged' };
  if (m0 === m1) return manual('The reps or set types changed in your main routine. Mort only copies set counts.');

  if (!REP_TYPES.includes(row.sourceType) || !REP_TYPES.includes(row.targetType)) {
    return manual('This exercise is not counted in reps, so Mort leaves it to you.');
  }
  if (!isStraight(mainWas) || !isStraight(main)) {
    return manual('The sets in your main routine are not all the same, so Mort can\'t copy the count safely.');
  }
  if (!sameRx(mainWas.sets[0]!, main.sets[0]!)) {
    return manual('Both the reps and the set count changed in your main routine. Mort only copies set counts.');
  }
  // Same count on both sides, however it got there.
  if (m1 === h1) return { kind: 'converged' };

  const homeStraight = isStraight(home);
  if (h0 !== h1) {
    if (choice === 'home') return { kind: 'keep_home' };
    if (choice === 'main' && homeStraight) return { kind: 'propose', from: h1, to: m1 };
    return { kind: 'conflict', priorMain: m0, priorHome: h0, main: m1, home: h1, canUseMain: homeStraight };
  }
  if (!homeStraight) {
    return manual('Your home sets are not all the same, so Mort can\'t tell which one to repeat.');
  }
  return choice === 'home' ? { kind: 'keep_home' } : { kind: 'propose', from: h1, to: m1 };
}

export function compare(rows: LinkRow[], main: Routine, home: Routine, choices: Choices = {}): Plan {
  const m = match('main', rows.map((r) => ({ rowId: r.rowId, was: r.source })), main.exercises);
  const h = match('home', rows.map((r) => ({ rowId: r.rowId, was: r.target })), home.exercises);
  const notices: string[] = [];
  const plans: RowPlan[] = [];

  for (const row of rows) {
    const [mi, hi] = [m.matched.get(row.rowId), h.matched.get(row.rowId)];
    if (mi === undefined || hi === undefined) continue;
    const [me, he] = [main.exercises[mi]!, home.exercises[hi]!];
    if (me.restSeconds !== row.source.restSeconds) notices.push(`${me.title}: rest time changed in main. Not copied.`);
    if (JSON.stringify(me.notes) !== JSON.stringify(row.source.notes)) {
      notices.push(`${me.title}: notes changed in main. Not copied.`);
    }
    if (me.supersetId !== row.source.supersetId) notices.push(`${me.title}: superset changed in main. Not copied.`);
    plans.push({
      rowId: row.rowId,
      sourceTitle: me.title,
      targetTitle: he.title,
      swapped: row.swapped,
      weightKg: he.sets[0]?.weightKg ?? null,
      sourceIndex: mi,
      targetIndex: hi,
      outcome: compareRow(row, me, he, choices[row.rowId]),
    });
  }
  for (const i of m.added) notices.push(`${main.exercises[i]!.title} is new in main. Add it at home in Hevy if you want it.`);
  if (m.reordered) notices.push('The exercise order changed in main. Not copied.');
  return { rows: plans, blockers: [...m.problems, ...h.problems], notices };
}

/** Moves the confirmed baseline forward for the rows that were settled. Other rows keep their old one. */
export function advance(rows: LinkRow[], plan: Plan, settled: Set<string>, main: Routine, home: Routine): LinkRow[] {
  return rows.map((row) => {
    const p = plan.rows.find((x) => x.rowId === row.rowId);
    if (!p || !settled.has(row.rowId)) return row;
    return { ...row, source: main.exercises[p.sourceIndex]!, target: home.exercises[p.targetIndex]! };
  });
}

export const settledRows = (plan: Plan): Set<string> =>
  new Set(
    plan.rows
      .filter((r) => ['propose', 'converged', 'keep_home'].includes(r.outcome.kind))
      .map((r) => r.rowId),
  );
