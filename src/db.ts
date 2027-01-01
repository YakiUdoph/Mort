export type Value = string | number | null;
export type Row = Record<string, unknown>;

/** The little SQL Mort needs, so the same store runs on Node's SQLite and inside a Cloudflare Durable Object. */
export interface Db {
  /** Runs one or more statements without values. */
  exec(sql: string): void;
  /** Runs one statement and returns its rows. */
  all(sql: string, ...values: Value[]): Row[];
  /** All or nothing. `fn` must not wait for anything. */
  tx<T>(fn: () => T): T;
  /** Called after a lifter's data is deleted, for storage that keeps old pages in a separate file. */
  compact(): void;
  close(): void;
}
