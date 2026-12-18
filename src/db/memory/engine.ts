/**
 * A small transactional table engine that behaves like PostgreSQL at READ COMMITTED.
 *
 * Transactions really do interleave. They are not run one at a time behind a mutex,
 * because that would hide the exact bugs we want tests to catch: a service that checks
 * "is there another owner?" without locking the workspace loses the race here just as it
 * would in production.
 *
 *  - Reads see committed rows plus the transaction's own writes.
 *  - Writes take row locks held to the end of the transaction, then re-check their
 *    predicate against the latest committed row.
 *  - Unique values are locked before checking, so a concurrent insert waits for the first
 *    transaction to commit or roll back.
 *  - Lock cycles are detected and abort the requester.
 *  - After a failed statement the transaction only accepts a rollback.
 */
import { ForeignKeyError, TransactionConflictError, UniqueConstraintError } from "../store.interface";

export interface Row {
  id: string;
}

export interface TableDefinition {
  unique?: ReadonlyArray<readonly string[]>;
  /** column -> referenced table */
  references?: Readonly<Record<string, string>>;
}

class LockManager {
  private readonly owners = new Map<string, MemoryTransaction>();
  private readonly waiters = new Map<string, Array<{ tx: MemoryTransaction; grant: () => void }>>();
  private readonly waitingOn = new Map<MemoryTransaction, string>();

  tryAcquire(tx: MemoryTransaction, key: string): boolean {
    const owner = this.owners.get(key);
    if (owner && owner !== tx) return false;
    this.owners.set(key, tx);
    tx.heldLocks.add(key);
    return true;
  }

  async acquire(tx: MemoryTransaction, key: string): Promise<void> {
    if (this.tryAcquire(tx, key)) return;
    if (this.wouldDeadlock(tx, key)) throw new TransactionConflictError("Deadlock detected");
    this.waitingOn.set(tx, key);
    await new Promise<void>((resolve) => {
      const queue = this.waiters.get(key) ?? [];
      queue.push({ tx, grant: resolve });
      this.waiters.set(key, queue);
    });
    this.waitingOn.delete(tx);
  }

  releaseAll(tx: MemoryTransaction): void {
    for (const key of tx.heldLocks) {
      const queue = this.waiters.get(key);
      const next = queue?.shift();
      if (queue && queue.length === 0) this.waiters.delete(key);
      if (next) {
        this.owners.set(key, next.tx);
        next.tx.heldLocks.add(key);
        next.grant();
      } else {
        this.owners.delete(key);
      }
    }
    tx.heldLocks.clear();
  }

  private wouldDeadlock(tx: MemoryTransaction, key: string): boolean {
    const seen = new Set<MemoryTransaction>();
    let owner = this.owners.get(key);
    while (owner && !seen.has(owner)) {
      if (owner === tx) return true;
      seen.add(owner);
      const blockedKey = this.waitingOn.get(owner);
      owner = blockedKey === undefined ? undefined : this.owners.get(blockedKey);
    }
    return false;
  }
}

export class MemoryDatabase {
  readonly locks = new LockManager();
  private readonly tables = new Map<string, Map<string, Row>>();

  constructor(readonly definitions: Readonly<Record<string, TableDefinition>>) {
    for (const name of Object.keys(definitions)) this.tables.set(name, new Map());
  }

  committed(table: string): Map<string, Row> {
    const rows = this.tables.get(table);
    if (!rows) throw new Error(`Unknown table ${table}`);
    return rows;
  }

  async transaction<T>(work: (tx: MemoryTransaction) => Promise<T>): Promise<T> {
    const tx = new MemoryTransaction(this);
    try {
      const result = await work(tx);
      tx.commit();
      return result;
    } finally {
      tx.finish();
    }
  }
}

export class MemoryTransaction {
  readonly heldLocks = new Set<string>();
  private readonly overlay = new Map<string, Map<string, Row | null>>();
  private state: "open" | "failed" | "closed" = "open";

  constructor(private readonly database: MemoryDatabase) {}

  async find<T extends Row>(table: string, where: (row: T) => boolean): Promise<T[]> {
    await this.enter();
    return this.visible<T>(table).filter(where).map((row) => structuredClone(row));
  }

  async insert<T extends Row>(table: string, row: T): Promise<T> {
    await this.enter();
    return this.guard(async () => {
      this.checkReferences(table, row);
      if (this.current<T>(table, row.id)) throw new UniqueConstraintError(table, ["id"]);
      await this.checkUnique(table, row);
      this.write(table, row.id, structuredClone(row));
      return structuredClone(row);
    });
  }

  async update<T extends Row>(
    table: string,
    where: (row: T) => boolean,
    change: (row: T) => Partial<T>,
  ): Promise<T[]> {
    await this.enter();
    return this.guard(async () => {
      const updated: T[] = [];
      for (const row of await this.lockMatching(table, where, false)) {
        const next = { ...row, ...structuredClone(change(row)) };
        await this.checkUnique(table, next, row);
        this.write(table, next.id, next);
        updated.push(structuredClone(next));
      }
      return updated;
    });
  }

  async delete<T extends Row>(table: string, where: (row: T) => boolean): Promise<T[]> {
    await this.enter();
    return this.guard(async () => {
      const rows = await this.lockMatching(table, where, false);
      for (const row of rows) this.write(table, row.id, null);
      return rows;
    });
  }

  /** SELECT ... FOR UPDATE [SKIP LOCKED] [LIMIT n] */
  async lock<T extends Row>(
    table: string,
    where: (row: T) => boolean,
    options: { skipLocked?: boolean; limit?: number; orderBy?: (a: T, b: T) => number } = {},
  ): Promise<T[]> {
    await this.enter();
    return this.guard(async () =>
      (await this.lockMatching(table, where, options.skipLocked ?? false, options.limit, options.orderBy)).map((row) =>
        structuredClone(row),
      ),
    );
  }

  commit(): void {
    if (this.state === "failed") throw new TransactionConflictError("Transaction was aborted by an earlier error");
    for (const [table, changes] of this.overlay) {
      const rows = this.database.committed(table);
      for (const [id, row] of changes) {
        if (row === null) rows.delete(id);
        else rows.set(id, row);
      }
    }
  }

  finish(): void {
    this.state = "closed";
    this.overlay.clear();
    this.database.locks.releaseAll(this);
  }

  /** Every statement is a scheduling point, as a network round trip would be. */
  private async enter(): Promise<void> {
    await Promise.resolve();
    if (this.state === "closed") throw new Error("Transaction already finished");
    if (this.state === "failed")
      throw new TransactionConflictError("Current transaction is aborted; statements are ignored until rollback");
  }

  private async guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      this.state = "failed";
      throw error;
    }
  }

  private async lockMatching<T extends Row>(
    table: string,
    where: (row: T) => boolean,
    skipLocked: boolean,
    limit = Number.POSITIVE_INFINITY,
    orderBy?: (a: T, b: T) => number,
  ): Promise<T[]> {
    const candidates = this.visible<T>(table).filter(where);
    if (orderBy) candidates.sort(orderBy);
    const locked: T[] = [];
    for (const candidate of candidates) {
      if (locked.length >= limit) break;
      const key = `row:${table}:${candidate.id}`;
      if (skipLocked) {
        if (!this.database.locks.tryAcquire(this, key)) continue;
      } else {
        await this.database.locks.acquire(this, key);
      }
      // The row may have changed or vanished while we waited.
      const latest = this.current<T>(table, candidate.id);
      if (latest && where(latest)) locked.push(latest);
    }
    return locked;
  }

  private async checkUnique<T extends Row>(table: string, row: T, previous?: T): Promise<void> {
    for (const fields of this.database.definitions[table]?.unique ?? []) {
      const key = uniqueKey(row, fields);
      if (key === null || (previous && uniqueKey(previous, fields) === key)) continue;
      await this.database.locks.acquire(this, `unique:${table}:${fields.join(",")}:${key}`);
      const clash = this.visible<T>(table).some((other) => other.id !== row.id && uniqueKey(other, fields) === key);
      if (clash) throw new UniqueConstraintError(table, fields);
    }
  }

  private checkReferences(table: string, row: Row): void {
    for (const [column, target] of Object.entries(this.database.definitions[table]?.references ?? {})) {
      const value = (row as unknown as Record<string, unknown>)[column];
      if (typeof value === "string" && !this.current(target, value)) throw new ForeignKeyError(table);
    }
  }

  private current<T extends Row>(table: string, id: string): T | undefined {
    const own = this.overlay.get(table)?.get(id);
    if (own === null) return undefined;
    return (own ?? this.database.committed(table).get(id)) as T | undefined;
  }

  private visible<T extends Row>(table: string): T[] {
    const changes = this.overlay.get(table);
    const base = this.database.committed(table);
    if (!changes) return [...base.values()] as T[];
    const merged = new Map<string, Row | null>(base);
    for (const [id, row] of changes) merged.set(id, row);
    return [...merged.values()].filter((row): row is Row => row !== null) as T[];
  }

  private write(table: string, id: string, row: Row | null): void {
    const changes = this.overlay.get(table) ?? new Map<string, Row | null>();
    changes.set(id, row);
    this.overlay.set(table, changes);
  }
}

/** NULL never conflicts, matching SQL. */
function uniqueKey(row: Row, fields: readonly string[]): string | null {
  const values = fields.map((field) => (row as unknown as Record<string, unknown>)[field]);
  return values.some((value) => value === null || value === undefined) ? null : JSON.stringify(values);
}

