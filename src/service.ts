import { advance, basis, compare, settledRows } from './core/compare.ts';
import type { Choices, LinkRow, Plan } from './core/compare.ts';
import { diffRoutine, exercisesKey, fingerprint } from './core/content.ts';
import { createBody, draftTarget, plannedTarget, unwritable, updateBody } from './core/payload.ts';
import type { Recorder } from './evidence.ts';
import { HevyError } from './hevy/client.ts';
import type { HevyClient } from './hevy/client.ts';
import type { ExerciseTemplate, Routine, UnreadableRoutine } from './hevy/types.ts';
import type { CreateChange, Link, Operation, Store, UpdateChange } from './store.ts';
import { ReconnectNeeded } from './tokens.ts';

/** A problem the lifter can understand and act on. */
export class Stop extends Error {
  override name = 'Stop';
  readonly lines: string[];
  constructor(...lines: string[]) {
    super(lines[0]);
    this.lines = lines;
  }
}

export interface SwapInput {
  index: number;
  templateId: string;
  weightKg: number | null;
}

export interface Reconciled {
  op: Operation;
  /** New routines that match what Mort sent. */
  candidates: Routine[];
  /** New routines Mort can't read, so one of them could be the copy. */
  unreadable: UnreadableRoutine[];
}

export interface Check {
  link: Link;
  main: Routine;
  home: Routine;
  plan: Plan;
  choices: Choices;
  /** Reasons the home routine can't be rewritten safely. Only set when there is something to write. */
  refusals: string[];
  /** Present when there is something to approve. */
  operationId: string | null;
}

export const MOVED = 'The exercises in your main routine changed in Hevy, so Mort cleared your swaps. Pick them again.';

const TEMPLATE_CACHE_MS = 10 * 60_000;

export class Service {
  #store: Store;
  #clientFor: (ownerId: string) => HevyClient;
  #record: Recorder;
  #templates = new Map<string, { at: number; list: Promise<ExerciseTemplate[]>; byId: Map<string, ExerciseTemplate> | null }>();
  /** Operations being sent by this process. Reconciling one of these would race with it. */
  #sending = new Set<string>();

  constructor(store: Store, clientFor: (ownerId: string) => HevyClient, record: Recorder) {
    this.#store = store;
    this.#clientFor = clientFor;
    this.#record = record;
  }

  routines(ownerId: string) {
    return this.#clientFor(ownerId).listRoutines();
  }
  routine(ownerId: string, id: string) {
    return this.#clientFor(ownerId).getRoutine(id);
  }

  /** Requests that arrive together share one read of the list. A failed read is not kept. */
  templates(ownerId: string): Promise<ExerciseTemplate[]> {
    const hit = this.#templates.get(ownerId);
    if (hit && Date.now() - hit.at < TEMPLATE_CACHE_MS) return hit.list;
    const entry = { at: Date.now(), list: this.#clientFor(ownerId).listTemplates(), byId: null as Map<string, ExerciseTemplate> | null };
    this.#templates.set(ownerId, entry);
    entry.list.then(
      (list) => { entry.byId = new Map(list.map((t) => [t.id, t])); },
      () => { if (this.#templates.get(ownerId) === entry) this.#templates.delete(ownerId); },
    );
    return entry.list;
  }

  /** The list as it is in memory now, without asking Hevy. */
  knownTemplates(ownerId: string): Map<string, ExerciseTemplate> | null {
    return this.#templates.get(ownerId)?.byId ?? null;
  }

  #assertFree(ownerId: string) {
    if (this.#store.openOperation(ownerId)) throw new Stop('Your last change is still being checked. Finish that first.');
  }

  /** `seen` is the `exercisesKey` the lifter was looking at, so a swap never lands on another exercise. */
  async previewCreate(ownerId: string, sourceId: string, gymName: string, swaps: SwapInput[], seen = ''): Promise<string> {
    if (this.#store.link(ownerId)) throw new Stop('You already have a linked routine. Unlink it first to start again.');
    this.#assertFree(ownerId);
    const gym = gymName.trim();
    if (!gym || gym.length > 40) throw new Stop('Give the second gym a name of up to 40 characters.');
    if (swaps.length === 0) throw new Stop('Pick at least one exercise to swap.');
    if (new Set(swaps.map((s) => s.index)).size !== swaps.length) throw new Stop('Swap each exercise only once.');
    for (const s of swaps) {
      if (s.weightKg !== null && !(s.weightKg >= 0 && s.weightKg <= 1000)) throw new Stop('Enter a weight between 0 and 1000 kg.');
    }
    const [source, templates] = await Promise.all([this.routine(ownerId, sourceId), this.templates(ownerId)]);
    if (seen && seen !== exercisesKey(source.exercises)) throw new Stop(MOVED);
    const types = new Map(templates.map((t) => [t.id, t.type]));
    const resolved = swaps.map((s) => {
      const template = templates.find((t) => t.id === s.templateId);
      if (!template) throw new Stop('That replacement isn’t in your Hevy exercise list.');
      return { index: s.index, template, weightKg: s.weightKg };
    });
    const draft = draftTarget(source, types, resolved);
    if (!draft.ok) throw new Stop(...draft.problems);
    const used = new Set([...source.exercises, ...draft.exercises].map((e) => e.templateId));
    return this.#store.preview(ownerId, {
      kind: 'create',
      sourceId,
      sourceFingerprint: fingerprint(source),
      gymName: gym,
      title: `${source.title} (${gym})`,
      folderId: source.folderId,
      sourceExercises: source.exercises,
      exercises: draft.exercises,
      swapped: resolved.map((r) => r.index),
      types: Object.fromEntries([...used].map((id) => [id, types.get(id) ?? 'unknown'])),
      dropped: draft.dropped,
    });
  }

  /** Reads both routines fresh, compares them, and prepares a preview if there is something to approve. */
  async check(ownerId: string, choices: Choices = {}): Promise<Check> {
    const link = this.#store.link(ownerId);
    if (!link) throw new Stop('There is no linked routine yet.');
    this.#assertFree(ownerId);
    const { main, home } = await this.#readPair(ownerId, link);
    const plan = compare(link.rows, main, home, choices);
    const kinds = new Set(plan.rows.map((r) => r.outcome.kind));
    const refusals = kinds.has('propose') && !plan.blockers.length ? this.#refusals(home, plan) : [];
    let operationId: string | null = null;
    if (plan.blockers.length === 0 && refusals.length === 0) {
      if (kinds.has('propose') || kinds.has('keep_home')) {
        operationId = this.#store.preview(ownerId, {
          kind: 'update', linkId: link.id, choices,
          sourceFingerprint: basis(main, plan), targetFingerprint: fingerprint(home),
        });
      } else if (kinds.has('converged')) {
        // Nothing to approve: both routines already say the same thing.
        this.#store.saveRows(link, advance(link.rows, plan, settledRows(plan), main, home));
      }
    }
    this.#record('check', {
      main: this.#store.alias('routine', main.id), home: this.#store.alias('routine', home.id),
      outcomes: plan.rows.map((r) => r.outcome.kind), blockers: plan.blockers.length, refusals: refusals.length, writes: 0,
    });
    return { link, main, home, plan, choices, refusals, operationId };
  }

  #refusals(home: Routine, plan: Plan): string[] {
    return [...home.fidelity, ...unwritable(plannedTarget(home, plan))];
  }

  async #readPair(ownerId: string, link: Link): Promise<{ main: Routine; home: Routine }> {
    const client = this.#clientFor(ownerId);
    const known = [link.gymName, link.rows.flatMap((r) => [r.source, r.target])];
    const read = async (id: string, which: string) => {
      try {
        return await client.getRoutine(id, known);
      } catch (e) {
        if (e instanceof HevyError && e.kind === 'not_found') {
          throw new Stop(`Hevy can’t find your ${which} routine. If you deleted it, unlink and set up again.${hevySaid(e)}`);
        }
        throw e;
      }
    };
    const [main, home] = await Promise.all([read(link.sourceId, 'main'), read(link.targetId, link.gymName)]);
    return { main, home };
  }

  /** Sends one approved preview, then reads it back. Returns the exercises it changed, so the page can point at them. */
  async apply(ownerId: string, operationId: string): Promise<string[]> {
    const op = this.#store.operation(ownerId, operationId);
    if (!op) throw new Stop('That preview is no longer available. Check for changes again.');
    // A repeated tap lands here. Report what happened instead of sending again.
    if (op.status !== 'ready' || !this.#store.claim(ownerId, operationId)) {
      return [];
    }
    let changed: string[] = [];
    this.#sending.add(op.id);
    try {
      if (op.change.kind === 'create') await this.#applyCreate(op, op.change);
      else changed = await this.#applyUpdate(op, op.change);
    } catch (e) {
      const now = this.#store.operation(ownerId, op.id);
      const { change } = op;
      const maybeSent = change.kind === 'create' ? change.knownIds !== undefined : change.expected !== undefined;
      if (now?.status === 'pending') {
        this.#store.setOperation(now, maybeSent ? 'uncertain' : 'not_saved', [this.#explain(e)], change);
      }
      if (!(e instanceof HevyError) && !(e instanceof Stop) && !(e instanceof ReconnectNeeded)) throw e;
    } finally {
      this.#sending.delete(op.id);
    }
    const done = this.#store.operation(ownerId, op.id)!;
    this.#record('apply', { operation: this.#store.alias('op', op.id), kind: op.change.kind, status: done.status });
    return changed;
  }

  async #applyCreate(op: Operation, change: CreateChange) {
    const client = this.#clientFor(op.ownerId);
    const source = await client.getRoutine(change.sourceId, [change.title, change.sourceExercises]);
    if (fingerprint(source) !== change.sourceFingerprint) {
      this.#store.setOperation(op, 'stale', ['Your main routine changed after this preview.']);
      return;
    }
    const { routines, unreadable } = await client.listRoutines();
    change.knownIds = [...routines, ...unreadable].flatMap((r) => r.id ?? []);
    this.#store.setOperation(op, 'pending', [], change);
    let id: string | null;
    try {
      id = await client.createRoutine(createBody(change.title, change.folderId, change.exercises), change.exercises);
    } catch (e) {
      this.#settleFailedWrite(op, change, e);
      return;
    }
    if (id === null) {
      this.#store.setOperation(op, 'uncertain', ['Hevy accepted the routine but didn’t say which one it is.'], change);
      return;
    }
    change.createdId = id;
    this.#store.setOperation(op, 'pending', [], change);
    await this.#verifyCreate(op, change, id);
  }

  async #verifyCreate(op: Operation, change: CreateChange, id: string) {
    if (id === change.sourceId) throw new Stop('That is your main routine, not the new copy.');
    let got: Routine;
    try {
      got = await this.#clientFor(op.ownerId).getRoutine(id, [change.title, change.exercises]);
    } catch (e) {
      this.#store.setOperation(op, 'uncertain', [`The routine was sent, but Mort couldn’t read it back yet.${hevySaid(e)}`], change);
      return;
    }
    const diffs = diffRoutine({ title: change.title, exercises: change.exercises }, got);
    this.#record('readback', { kind: 'create', home: this.#store.alias('routine', id), differences: diffs.length });
    if (diffs.length) {
      this.#store.setOperation(op, 'mismatch', diffs, change);
      return;
    }
    const rows = change.sourceExercises.map((source, i): LinkRow => ({
      rowId: `r${i}`,
      swapped: change.swapped.includes(i),
      sourceType: change.types[source.templateId] ?? 'unknown',
      targetType: change.types[got.exercises[i]!.templateId] ?? 'unknown',
      source,
      target: got.exercises[i]!,
    }));
    this.#store.complete({ ...op, change }, { sourceId: change.sourceId, targetId: id, gymName: change.gymName, rows });
  }

  async #applyUpdate(op: Operation, change: UpdateChange): Promise<string[]> {
    const link = this.#store.link(op.ownerId);
    if (!link || link.id !== change.linkId) throw new Stop('The link changed after this preview.');
    const { main, home } = await this.#readPair(op.ownerId, link);
    const plan = compare(link.rows, main, home, change.choices);
    if (basis(main, plan) !== change.sourceFingerprint || fingerprint(home) !== change.targetFingerprint) {
      this.#store.setOperation(op, 'stale', ['One of the routines changed after this preview.']);
      return [];
    }
    if (plan.blockers.length) throw new Stop(...plan.blockers);
    const settled = settledRows(plan);

    const changed = plan.rows.filter((r) => r.outcome.kind === 'propose').map((r) => r.rowId);
    if (changed.length === 0) {
      this.#store.complete(op, { ...link, rows: advance(link.rows, plan, settled, main, home) });
      return [];
    }
    const refusals = this.#refusals(home, plan);
    if (refusals.length) throw new Stop(...refusals);
    if (home.id !== link.targetId || home.id === link.sourceId) throw new Error('Refusing to write to the main routine');

    const exercises = plannedTarget(home, plan);
    const wanted: Routine = { ...home, exercises };
    change.expected = {
      title: home.title, folderId: home.folderId, exercises, ...(home.notes === undefined ? {} : { notes: home.notes }),
    };
    change.nextRows = advance(link.rows, plan, settled, main, wanted);
    this.#store.setOperation(op, 'pending', [], change);
    try {
      await this.#clientFor(op.ownerId).updateRoutine(link.targetId, updateBody(home, exercises), exercises);
    } catch (e) {
      this.#settleFailedWrite(op, change, e);
      return [];
    }
    await this.#verifyUpdate(op, change, link);
    return changed;
  }

  async #verifyUpdate(op: Operation, change: UpdateChange, link: Link) {
    const { expected, nextRows } = change;
    if (!expected || !nextRows) throw new Error('Nothing was sent for this operation');
    let got: Routine;
    try {
      got = await this.#clientFor(op.ownerId).getRoutine(link.targetId, expected);
    } catch (e) {
      this.#store.setOperation(op, 'uncertain', [`The change was sent, but Mort couldn’t read it back yet.${hevySaid(e)}`], change);
      return;
    }
    const diffs = diffRoutine(expected, got);
    this.#record('readback', { kind: 'update', home: this.#store.alias('routine', got.id), differences: diffs.length });
    if (diffs.length === 0) {
      this.#store.complete({ ...op, change }, { ...link, rows: nextRows });
    } else if (fingerprint(got) === change.targetFingerprint) {
      this.#store.setOperation(op, 'not_saved', ['Hevy still has the earlier version. Nothing was changed.'], change);
    } else {
      this.#store.setOperation(op, 'mismatch', diffs, change);
    }
  }

  #settleFailedWrite(op: Operation, change: Operation['change'], e: unknown) {
    // ReconnectNeeded means Hevy answered 401 or no token was available, so the write was not processed.
    const refused = e instanceof ReconnectNeeded || (e instanceof HevyError && !e.outcomeUnknown);
    this.#store.setOperation(op, refused ? 'not_saved' : 'uncertain', [this.#explain(e)], change);
    if (!(e instanceof HevyError) && !(e instanceof ReconnectNeeded)) throw e;
  }

  /**
   * Settles a write whose answer was lost, using reads only. A create is never sent again: the
   * lifter confirms which routine is the new one.
   */
  async reconcile(ownerId: string, operationId: string, confirmedId?: string): Promise<Reconciled> {
    const op = this.#store.operation(ownerId, operationId);
    if (!op) throw new Stop('That change is no longer available.');
    if (!['pending', 'uncertain'].includes(op.status) || this.#sending.has(op.id)) return { op, candidates: [], unreadable: [] };
    const reload = () => this.#store.operation(ownerId, operationId)!;
    const settled = (): Reconciled => ({ op: reload(), candidates: [], unreadable: [] });

    if (op.change.kind === 'update') {
      const link = this.#store.link(ownerId);
      if (!link || link.id !== op.change.linkId) throw new Stop('The link no longer exists.');
      // Interrupted before sending: nothing to look for.
      if (!op.change.expected) this.#store.setOperation(op, 'not_saved', ['The change was never sent.']);
      else await this.#verifyUpdate(op, op.change, link);
      return settled();
    }

    const { change } = op;
    if (!change.knownIds) {
      this.#store.setOperation(op, 'not_saved', ['The routine was never sent.']);
      return settled();
    }
    if (change.createdId) {
      await this.#verifyCreate(op, change, change.createdId);
      return settled();
    }
    const known = change.knownIds;
    const all = await this.routines(ownerId);
    const unreadable = all.unreadable.filter((r) => r.id === null || !known.includes(r.id));
    const candidates = all.routines.filter((r) => !known.includes(r.id) && diffRoutine({ title: change.title, exercises: change.exercises }, r).length === 0);
    if (confirmedId !== undefined) {
      if (!candidates.some((r) => r.id === confirmedId)) throw new Stop('That routine doesn’t match the copy Mort sent.');
      change.createdId = confirmedId;
      await this.#verifyCreate(op, change, confirmedId);
      return settled();
    }
    return { op: reload(), candidates, unreadable };
  }

  /** The lifter looked in Hevy and the new routine isn't there. Frees them to preview again. */
  abandonCreate(ownerId: string, operationId: string) {
    const op = this.#store.operation(ownerId, operationId);
    if (op?.change.kind === 'create' && op.status === 'uncertain' && !op.change.createdId) {
      this.#store.setOperation(op, 'not_saved', ['You confirmed the routine isn’t in Hevy.']);
    }
  }

  disconnect(ownerId: string) {
    this.#store.purge(ownerId);
    this.#templates.delete(ownerId);
    this.#record('disconnect', {});
  }

  #explain(e: unknown): string {
    if (e instanceof Stop) return e.lines.join(' ');
    return explain(e);
  }
}

const hevySaid = (e: unknown) => ((e instanceof HevyError || e instanceof ReconnectNeeded) && e.said ? ` Hevy said: “${e.said}”` : '');

/** Says only what Hevy's answer supports, then Hevy's own words if it gave any. At the routine limit both say the same. */
export const explain = (e: unknown): string => cause(e) + (e instanceof HevyError && e.kind === 'routine_limit' ? '' : hevySaid(e));

function cause(e: unknown): string {
  if (e instanceof ReconnectNeeded) return 'Hevy no longer accepts this connection. Connect again.';
  if (!(e instanceof HevyError)) return 'Something went wrong in Mort. Nothing more was sent.';
  switch (e.kind) {
    case 'auth': return 'Hevy no longer accepts this connection. Connect again.';
    case 'routine_limit':
      return 'Hevy says you’ve reached your routine limit. Free accounts can keep 4. Delete one you don’t need in Hevy, then try again.';
    case 'forbidden': return 'Hevy refused this. Mort may not have the permission it needs.';
    case 'not_found': return 'Hevy can’t find that routine in your account.';
    case 'invalid': return 'Hevy didn’t accept the routine. Nothing was saved.';
    case 'rate_limited': return 'Hevy is limiting requests. Wait 5 minutes, then try again.';
    case 'conflict': return 'Hevy reported a conflict. Mort needs to check what was saved.';
    case 'bad_response': return 'Hevy’s answer wasn’t in the format Mort expects.';
    case 'timeout': return 'Hevy took too long to answer.';
    case 'network': return 'Mort couldn’t reach Hevy.';
    case 'server': return 'Hevy had a problem answering.';
  }
}
