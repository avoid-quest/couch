import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  DatabaseSync,
  type DatabaseSyncOptions,
  type SQLInputValue,
  type StatementResultingChanges,
  type StatementSync,
} from "node:sqlite";

type Prepared<Row, P extends unknown[]> = {
  all: (...params: P) => Row[];
  get: (...params: P) => Row | undefined;
  run: (...params: P) => StatementResultingChanges;
  iterate: (...params: P) => IterableIterator<Row>;
};

export class Database extends DatabaseSync {
  #statements = new Map<string, StatementSync>();

  query<
    Row = Record<string, unknown>,
    P extends SQLInputValue[] = SQLInputValue[],
  >(sql: string) {
    let statement = this.#statements.get(sql);
    if (!statement) this.#statements.set(sql, (statement = this.prepare(sql)));
    // oxlint-disable-next-line typescript/consistent-type-assertions -- the SQL beside each query names the columns of its Row
    const prepared = statement as unknown as Prepared<Row, P>;
    return {
      all: (...params: P) => prepared.all(...params),
      get: (...params: P) => prepared.get(...params) ?? null,
      one: (...params: P): Row => {
        const row = prepared.get(...params);
        if (!row) throw new Error(`Couch's database has no row for: ${sql}`);
        return row;
      },
      run: (...params: P) => prepared.run(...params),
      iterate: (...params: P) => prepared.iterate(...params),
    };
  }

  transaction<A extends unknown[], R>(body: (...args: A) => R) {
    const run =
      (begin: string) =>
      (...args: A): R => {
        const nested = this.isTransaction;
        this.exec(nested ? "SAVEPOINT nested" : begin);
        try {
          const result = body(...args);
          this.exec(nested ? "RELEASE nested" : "COMMIT");
          return result;
        } catch (error) {
          this.exec(nested ? "ROLLBACK TO nested; RELEASE nested" : "ROLLBACK");
          throw error;
        }
      };
    return Object.assign(run("BEGIN"), { immediate: run("BEGIN IMMEDIATE") });
  }
}

export function openDatabase(path: string, options: DatabaseSyncOptions = {}) {
  if (path !== ":memory:")
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path, options);
  db.exec("PRAGMA journal_mode = WAL");
  return db;
}
