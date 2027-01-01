/** Everything that only works on Node: a database file, a log file and a listening server. */
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from './app.ts';
import type { App } from './app.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { recorder } from './evidence.ts';
import type { Recorder } from './evidence.ts';
import { Store } from './store.ts';

function fileDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  return {
    exec: (sql) => db.exec(sql),
    all: (sql, ...values) => db.prepare(sql).all(...values),
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = fn();
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    compact: () => db.exec('PRAGMA wal_checkpoint(TRUNCATE)'),
    close: () => db.close(),
  };
}

export const openStore = (path: string, storageKey: Buffer, sessionSecret: Buffer): Store =>
  new Store(fileDb(path), storageKey, sessionSecret);

/** One file per day. Nothing is written when no folder is set. */
export function fileRecorder(dir: string | null, fixture: boolean): Recorder {
  if (!dir) return () => {};
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${fixture ? 'fixture' : 'live'}-${new Date().toISOString().slice(0, 10)}.jsonl`);
  return recorder(fixture, (line) => appendFileSync(file, `${line}\n`));
}

export interface NodeApp extends App {
  store: Store;
  close(): Promise<void>;
}

export function createNodeApp(cfg: Config, log: (line: string) => void = console.log): NodeApp {
  const store = openStore(cfg.dbPath, cfg.storageKey, cfg.sessionSecret);
  const app = createApp(cfg, { store, record: fileRecorder(cfg.evidenceDir, cfg.fixture), log });
  return {
    ...app,
    store,
    close: () => new Promise((done) => {
      app.server.closeAllConnections();
      app.server.close(() => {
        store.close();
        done();
      });
    }),
  };
}
