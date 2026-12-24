/**
 * The adapter from the "sql" prototype to the shared black-box suite. The prototype's own programs run unchanged.
 *
 * What it settles:
 * - `poll` is the timer's own input, `watch/tick`, sent with the due time the timer wrote. No clock is moved.
 * - `send` to Watch resolves when the host's answer was handled too (`settled`), because `scan` only writes a request.
 * - Nothing in the prototype runs a connection by itself, so `settle` calls `Connection.deliver` until it moves nothing.
 * - A kill is counted at the driver: every `exec`, `prepare`, `all`, `run` and `get` of `node:sqlite` is one call, so
 *   BEGIN, COMMIT and each statement of a step are calls of their own. A dead copy's handles are closed with no COMMIT.
 */
import { Cause, Effect, Exit, Layer, Schema, Scope } from "effect";
import { SqlClient } from "effect/sql";
import { join } from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";

import type { Change, Driver, Host, Running, Said } from "../../conformance/driver.ts";
import { Cell, Connection, Process } from "../../contenders/sql/kernel.ts";
import { Brief } from "../../contenders/sql/programs/brief.ts";
import { Found, Notes } from "../../contenders/sql/programs/notes.ts";
import { Changed, Folder, Watch } from "../../contenders/sql/programs/watch.ts";

// ---- A kill switch under node:sqlite ------------------------------------------------------------------------------

export class Killed extends Error {}

interface Copy {
  dead: boolean;
  armed: number;
  calls: number;
  readonly dir: string;
  readonly open: Set<DatabaseSync>;
}

const copies = new Set<Copy>();
const ofDb = new WeakMap<DatabaseSync, Copy>();
const ofStatement = new WeakMap<StatementSync, Copy>();
const close = DatabaseSync.prototype.close;

const die = (copy: Copy): void => {
  copy.dead = true;
  // The operating system drops a dead process's handles. An open transaction is never committed.
  for (const db of copy.open) if (db.isOpen) close.call(db);
};
/** Every armed kill that really fell, and the SQL it fell before. */
export const fallen = { count: 0, at: [] as Array<string> };

const count = (copy: Copy | undefined, what: string): void => {
  if (copy === undefined) return;
  if (copy.dead) throw new Killed("this copy was killed");
  copy.calls += 1;
  copy.armed -= 1;
  if (copy.armed <= 0) {
    fallen.count += 1;
    fallen.at.push(what);
    die(copy);
    throw new Killed("killed at a storage call");
  }
};
const copyOf = (db: DatabaseSync): Copy | undefined => {
  const known = ofDb.get(db);
  if (known !== undefined) return known;
  const file = db.location();
  for (const copy of copies) {
    if (!copy.dead && file !== null && file.startsWith(copy.dir)) {
      ofDb.set(db, copy);
      copy.open.add(db);
      return copy;
    }
  }
  return undefined;
};
for (const method of ["exec", "prepare"] as const) {
  const original = DatabaseSync.prototype[method] as (this: DatabaseSync, ...args: Array<any>) => any;
  (DatabaseSync.prototype as any)[method] = function (this: DatabaseSync, ...args: Array<any>) {
    const copy = copyOf(this);
    count(copy, String(args[0]));
    const result = original.apply(this, args);
    if (copy !== undefined && result instanceof StatementSync) ofStatement.set(result, copy);
    return result;
  };
}
for (const method of ["all", "run", "get"] as const) {
  const original = StatementSync.prototype[method] as (this: StatementSync, ...args: Array<any>) => any;
  (StatementSync.prototype as any)[method] = function (this: StatementSync, ...args: Array<any>) {
    count(ofStatement.get(this), this.sourceSQL);
    return original.apply(this, args);
  };
}
DatabaseSync.prototype.close = function (this: DatabaseSync) {
  if (this.isOpen) close.call(this);
};

// ---- The driver ---------------------------------------------------------------------------------------------------

const due = Cell.make("every/watch/tick", Schema.NullOr(Schema.Number), { initial: null });

const canonical = (event: string, payload: any): ReadonlyArray<Said> => {
  switch (event) {
    case "saved":
      return [{ tag: "saved", data: payload.note }];
    case "archived":
      return [{ tag: "archived", data: { id: payload.note.id } }];
    case "undone":
    case "redone":
    case "nothing-to-undo":
    case "nothing-to-redo":
      return [];
    default:
      return [{ tag: event, data: payload }];
  }
};

export interface Parts {
  readonly notes: any;
  readonly found: any;
  readonly brief: any;
  /** Left out, the prototype's own Watch. */
  readonly watch?: typeof Watch;
}

export const make = (name: string, parts: Parts): Driver & { readonly calls: (running: Running) => number } => {
  const callsOf = new WeakMap<Running, Copy>();
  return {
    name,
    calls: (running) => callsOf.get(running)!.calls,
    can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
    start: async (dir: string, host: Host) => {
      const copy: Copy = { dead: false, armed: Number.POSITIVE_INFINITY, calls: 0, dir, open: new Set() };
      copies.add(copy);
      const scope = Scope.makeUnsafe();
      const run = async <A>(effect: Effect.Effect<A, unknown>): Promise<A> => {
        if (copy.dead) throw new Killed("this copy was killed");
        const exit = await Effect.runPromiseExit(effect);
        if (copy.dead) throw new Killed("this copy was killed");
        if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause).split("\n")[0]);
        return exit.value;
      };
      const folder = Layer.succeed(Folder, {
        changes: (path) => Effect.promise(() => host.changes(path) as Promise<ReadonlyArray<Change>>),
      });
      const open = (program: any, file: string): Effect.Effect<Process<string, any>, unknown> =>
        (Process.open(program, { filename: join(dir, `${file}.db`) }) as Effect.Effect<Process<string, any>, unknown, any>).pipe(
          Effect.provide(folder),
          Scope.provide(scope),
        ) as Effect.Effect<Process<string, any>, unknown>;

      const TheWatch = (parts.watch ?? Watch)({ folder: "repo", every: "10 hours" });
      const world: Record<string, Process<string, any>> = {
        "notes-a": await run(open(parts.notes, "notes-a")),
        "notes-b": await run(open(parts.notes, "notes-b")),
        watch: await run(open(TheWatch, "watch")),
        brief: await run(open(parts.brief, "brief")),
      };
      // The timer arms itself in a fiber of its own just after the first open.
      while ((await run(world["watch"]!.query(Cell.get(due)))) === null) await new Promise((resolve) => setImmediate(resolve));

      const heard = Connection.make({ from: parts.notes, event: parts.found, to: parts.brief, input: "heard" as never });
      const changed = Connection.make({ from: TheWatch, event: Changed, to: parts.brief, input: "changed" as never });
      const settle = Effect.gen(function* () {
        while (true) {
          for (const process of Object.values(world)) yield* process.settled;
          const moved =
            (yield* Connection.deliver(heard, world["notes-a"]!, world["brief"]!)) +
            (yield* Connection.deliver(changed, world["watch"]!, world["brief"]!));
          if (moved === 0) return;
        }
      });

      const running: Running = {
        send: (process, input) =>
          run(
            Effect.gen(function* () {
              const to = world[process]!;
              if (input.tag === "poll") {
                const payload = JSON.stringify({ due: yield* to.query(Cell.get(due)) });
                yield* to.sendEncoded({ id: input.id, input: "watch/tick", payload });
              } else {
                yield* to.sendEncoded({ id: input.id, input: input.tag, payload: JSON.stringify(input.data) });
              }
              if (process === "watch") yield* to.settled;
            }),
          ),
        settle: () => run(settle),
        said: (process) =>
          run(
            world[process]!.query(
              SqlClient.SqlClient.use((sql) => sql<{ event: string; payload: string }>`SELECT event, payload FROM kalfa_outbox ORDER BY seq`),
            ),
          ).then((rows) => rows.flatMap((row) => canonical(row.event, JSON.parse(row.payload)))),
        kill: async () => {
          if (!copy.dead) die(copy);
          copies.delete(copy);
          await Effect.runPromiseExit(Scope.close(scope, Exit.void));
        },
        killAtStorageCall: (n) => {
          copy.armed = n;
        },
      };
      callsOf.set(running, copy);
      return running;
    },
  };
};

export const asBuilt = make("sql-as-built", { notes: Notes, found: Found, brief: Brief });
