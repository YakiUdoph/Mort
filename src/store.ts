import type { LinkRow } from './core/compare.ts';
import { hmac, open, randomId, seal } from './crypto.ts';
import type { Db, Row, Value } from './db.ts';
import type { TokenSet } from './hevy/oauth.ts';
import type { RoutineExercise } from './hevy/types.ts';

const HOUR = 3_600_000;
export const SESSION_MS = 30 * 24 * HOUR;
const STATE_MS = 10 * 60_000;

export interface LinkData {
  sourceId: string;
  targetId: string;
  gymName: string;
  rows: LinkRow[];
}
export interface Link extends LinkData {
  id: string;
  ownerId: string;
}

export interface CreateChange {
  kind: 'create';
  sourceId: string;
  sourceFingerprint: string;
  gymName: string;
  title: string;
  folderId: number | null;
  sourceExercises: RoutineExercise[];
  exercises: RoutineExercise[];
  swapped: number[];
  types: Record<string, string>;
  dropped: string[];
  /** Routine IDs that existed just before the create was sent. Used only to recover a lost answer. */
  knownIds?: string[];
  createdId?: string;
}
export interface UpdateChange {
  kind: 'update';
  linkId: string;
  sourceFingerprint: string;
  targetFingerprint: string;
  choices: Record<string, 'main' | 'home'>;
  /** Filled in just before sending so a lost answer can be checked against it. */
  expected?: { title: string; folderId: number | null; notes?: string | null; exercises: RoutineExercise[] };
  nextRows?: LinkRow[];
}
export type Change = CreateChange | UpdateChange;

/**
 * ready: previewed, nothing sent. pending: sent or being sent. uncertain: Hevy's answer was lost.
 * verified: read back and correct. mismatch: read back and different. not_saved: Hevy refused it.
 * stale: something changed after the preview.
 */
export type OpStatus = 'ready' | 'pending' | 'uncertain' | 'verified' | 'mismatch' | 'not_saved' | 'stale';

export interface Operation {
  id: string;
  ownerId: string;
  status: OpStatus;
  change: Change;
  detail: string[];
  updatedAt: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS connections (
  owner_id TEXT PRIMARY KEY, provider_key TEXT NOT NULL UNIQUE, sealed TEXT NOT NULL,
  needs_reconnect INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY, owner_id TEXT REFERENCES connections(owner_id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY, session_hash TEXT NOT NULL, expires_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL UNIQUE REFERENCES connections(owner_id) ON DELETE CASCADE,
  sealed TEXT NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS operations (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES connections(owner_id) ON DELETE CASCADE,
  status TEXT NOT NULL, sealed TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
-- One unresolved write per lifter. This is what stops a double tap or a second tab.
CREATE UNIQUE INDEX IF NOT EXISTS one_open_write ON operations(owner_id) WHERE status IN ('pending', 'uncertain');
`;

interface ConnectionSecret {
  tokens: TokenSet;
  username: string;
  /** Hevy's own words when it refused to renew. Kept so every page can say why until the lifter reconnects. */
  refusal?: string;
}

export class Store {
  #db: Db;
  #storageKey: Buffer;
  #sessionSecret: Buffer;

  constructor(db: Db, storageKey: Buffer, sessionSecret: Buffer) {
    this.#db = db;
    this.#db.exec(SCHEMA);
    this.#storageKey = storageKey;
    this.#sessionSecret = sessionSecret;
  }

  close() {
    this.#db.close();
  }

  #run = (sql: string, ...values: Value[]) => void this.#db.all(sql, ...values);
  #get = (sql: string, ...values: Value[]) => this.#db.all(sql, ...values)[0];

  #hash = (label: string, v: string) => hmac(this.#sessionSecret, label, v);
  alias = (kind: string, id: string) => `${kind}_${this.#hash('alias', id).slice(0, 6)}`;
  csrf = (sessionId: string) => this.#hash('csrf', sessionId);

  // Sessions and OAuth state

  createSession(ownerId: string | null): string {
    const id = randomId();
    this.#run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
    this.#run('INSERT INTO sessions VALUES (?, ?, ?)', this.#hash('session', id), ownerId, Date.now() + SESSION_MS);
    return id;
  }

  session(id: string): { ownerId: string | null } | null {
    const row = this.#get('SELECT owner_id FROM sessions WHERE id_hash = ? AND expires_at > ?',
      this.#hash('session', id), Date.now());
    return row ? { ownerId: row.owner_id as string | null } : null;
  }

  deleteSession(id: string) {
    this.#run('DELETE FROM sessions WHERE id_hash = ?', this.#hash('session', id));
  }

  createState(sessionId: string): string {
    const state = randomId();
    this.#run('DELETE FROM oauth_states WHERE expires_at < ?', Date.now());
    this.#run('INSERT INTO oauth_states VALUES (?, ?, ?)',
      this.#hash('state', state), this.#hash('session', sessionId), Date.now() + STATE_MS);
    return state;
  }

  /** True once, for the session that started the connection. */
  useState(sessionId: string, state: string): boolean {
    const row = this.#get('DELETE FROM oauth_states WHERE state_hash = ? AND session_hash = ? RETURNING expires_at',
      this.#hash('state', state), this.#hash('session', sessionId));
    return row !== undefined && (row.expires_at as number) > Date.now();
  }

  // Connection

  saveConnection(hevyUserId: string, username: string, tokens: TokenSet): string {
    const providerKey = this.#hash('hevy-user', hevyUserId);
    return this.#db.tx(() => {
      const old = this.#get('SELECT owner_id FROM connections WHERE provider_key = ?', providerKey);
      const ownerId = (old?.owner_id as string | undefined) ?? randomId(16);
      const sealed = seal(this.#storageKey, `connection:${ownerId}`, { tokens, username });
      this.#run(
        `INSERT INTO connections VALUES (?, ?, ?, 0, ?)
         ON CONFLICT(owner_id) DO UPDATE SET sealed = excluded.sealed, needs_reconnect = 0`,
        ownerId, providerKey, sealed, Date.now(),
      );
      return ownerId;
    });
  }

  connection(ownerId: string): (ConnectionSecret & { needsReconnect: boolean }) | null {
    const row = this.#get('SELECT sealed, needs_reconnect FROM connections WHERE owner_id = ?', ownerId);
    if (!row) return null;
    const secret = open<ConnectionSecret>(this.#storageKey, `connection:${ownerId}`, row.sealed as string);
    return { ...secret, needsReconnect: row.needs_reconnect === 1 };
  }

  /** For local tools on a database with exactly one connected account. */
  onlyOwner(): string | null {
    const rows = this.#db.all('SELECT owner_id FROM connections LIMIT 2');
    return rows.length === 1 ? (rows[0]!.owner_id as string) : null;
  }

  saveTokens(ownerId: string, tokens: TokenSet) {
    const c = this.connection(ownerId);
    if (!c) return;
    const sealed = seal(this.#storageKey, `connection:${ownerId}`, { tokens, username: c.username });
    this.#run('UPDATE connections SET sealed = ? WHERE owner_id = ?', sealed, ownerId);
  }

  markReconnect(ownerId: string, refusal: string) {
    const c = this.connection(ownerId);
    if (!c) return;
    const sealed = seal(this.#storageKey, `connection:${ownerId}`, { tokens: c.tokens, username: c.username, refusal });
    this.#run('UPDATE connections SET sealed = ?, needs_reconnect = 1 WHERE owner_id = ?', sealed, ownerId);
  }

  /** Removes the connection and, through cascades, its sessions, link and operations. */
  purge(ownerId: string) {
    this.#run('DELETE FROM connections WHERE owner_id = ?', ownerId);
    this.#db.compact();
  }

  // Link

  link(ownerId: string): Link | null {
    const row = this.#get('SELECT id, sealed FROM links WHERE owner_id = ?', ownerId);
    if (!row) return null;
    const id = row.id as string;
    return { id, ownerId, ...open<LinkData>(this.#storageKey, `link:${id}`, row.sealed as string) };
  }

  #putLink(ownerId: string, id: string, data: LinkData) {
    if (data.sourceId === data.targetId) throw new Error('A routine cannot be linked to itself');
    this.#run(
      `INSERT INTO links VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET sealed = excluded.sealed, updated_at = excluded.updated_at`,
      id, ownerId, seal(this.#storageKey, `link:${id}`, data), Date.now(),
    );
  }

  saveRows(link: Link, rows: LinkRow[]) {
    const { sourceId, targetId, gymName } = link;
    this.#putLink(link.ownerId, link.id, { sourceId, targetId, gymName, rows });
  }

  /** Forgets the pairing. Both routines stay in Hevy. */
  unlink(ownerId: string) {
    this.#db.tx(() => {
      this.#run('DELETE FROM links WHERE owner_id = ?', ownerId);
      this.#run('DELETE FROM operations WHERE owner_id = ?', ownerId);
    });
  }

  /** Both routine names as last confirmed. They come from finished operations, because a link doesn't hold them. */
  names({ ownerId, gymName }: Link): { main: string | null; home: string | null } {
    const names: { main: string | null; home: string | null } = { main: null, home: null };
    for (const row of this.#db.all(`SELECT * FROM operations WHERE owner_id = ? AND status = 'verified' ORDER BY updated_at`, ownerId)) {
      const { change } = this.#readOp(row)!;
      if (change.kind === 'create') {
        names.home = change.title;
        names.main = change.title.slice(0, -` (${gymName})`.length);
      } else if (change.expected) names.home = change.expected.title;
    }
    return names;
  }

  // Operations

  /** Replaces any earlier unsent preview, so only the newest one can be applied. */
  preview(ownerId: string, change: Change): string {
    const id = randomId(16);
    const now = Date.now();
    this.#db.tx(() => {
      this.#run(`DELETE FROM operations WHERE owner_id = ? AND status IN ('ready', 'stale')`, ownerId);
      this.#run('INSERT INTO operations VALUES (?, ?, ?, ?, ?, ?)',
        id, ownerId, 'ready', seal(this.#storageKey, `op:${id}`, { change, detail: [] }), now, now);
    });
    return id;
  }

  #readOp(row: Row | undefined): Operation | null {
    if (!row) return null;
    const id = row.id as string;
    const body = open<{ change: Change; detail: string[] }>(this.#storageKey, `op:${id}`, row.sealed as string);
    return {
      id, ownerId: row.owner_id as string, status: row.status as OpStatus, updatedAt: row.updated_at as number, ...body,
    };
  }

  operation(ownerId: string, id: string): Operation | null {
    return this.#readOp(this.#get('SELECT * FROM operations WHERE id = ? AND owner_id = ?', id, ownerId));
  }

  openOperation(ownerId: string): Operation | null {
    return this.#readOp(
      this.#get(`SELECT * FROM operations WHERE owner_id = ? AND status IN ('pending', 'uncertain')`, ownerId),
    );
  }

  /** Claims a preview for sending. Only one caller can win. */
  claim(ownerId: string, id: string): boolean {
    try {
      return this.#get(
        `UPDATE operations SET status = 'pending', updated_at = ? WHERE id = ? AND owner_id = ? AND status = 'ready' RETURNING id`,
        Date.now(), id, ownerId,
      ) !== undefined;
    } catch (e) {
      if (e instanceof Error && /UNIQUE/.test(e.message)) return false;
      throw e;
    }
  }

  setOperation(op: Operation, status: OpStatus, detail: string[] = [], change: Change = op.change) {
    this.#run('UPDATE operations SET status = ?, sealed = ?, updated_at = ? WHERE id = ? AND owner_id = ?',
      status, seal(this.#storageKey, `op:${op.id}`, { change, detail }), Date.now(), op.id, op.ownerId);
  }

  /** Saves the new baseline and closes the operation together, so neither can exist without the other. */
  complete(op: Operation, link: LinkData & { id?: string }) {
    this.#db.tx(() => {
      const { sourceId, targetId, gymName, rows } = link;
      this.#putLink(op.ownerId, link.id ?? randomId(16), { sourceId, targetId, gymName, rows });
      this.setOperation(op, 'verified');
    });
  }
}
