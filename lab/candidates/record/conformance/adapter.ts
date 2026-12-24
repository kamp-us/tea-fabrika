/**
 * Drives the model through the lab's black-box interface, over `StoreSql` on a real SQLite file.
 *
 * What counts as a storage call: each `append`, `read`, `find` and `loadSnapshot` or `saveSnapshot`, each one SQL
 * statement. A kill falls before the nth call, or with `side: "after"` just after it: the bytes landed and the answer
 * is lost. The empty reads of the one-second poll are too slow to land in a run.
 */
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Exit, Layer, Scope, Stream } from "effect";
import type { Driver, Host, Running, Said } from "../../../conformance/driver.ts";
import { Connection, Process } from "../program/index.ts";
import { BriefImpl } from "../programs/Brief.ts";
import { NotesImpl } from "../programs/Notes.ts";
import { Change, WatchImpl, Worktree } from "../programs/Watch.ts";
import { Store } from "../state/index.ts";
import * as StoreSql from "../store-sql/StoreSql.ts";

const note = ({ id, text }: { readonly id: number; readonly text: string }) => ({ id, text });
const canonical = (event: any): ReadonlyArray<Said> => {
  const { _tag: tag, ...data } = event;
  switch (tag) {
    case "saved":
      return [{ tag, data: note(event.note) }];
    case "archived":
      return [{ tag, data: { id: event.note.id } }];
    case "found":
    case "matched":
      return [{ tag, data: { ...data, notes: event.notes.map(note) } }];
    case "scanned":
      return [{ tag, data: { changes: event.changes.map(({ change, path }: Change) => ({ path, change })) } }];
    case "missing":
    case "changed":
    case "unmatched":
    case "repeated":
      return [{ tag, data }];
    default:
      return []; // undone, redone, nothing-to-undo, nothing-to-redo, cannot-undo, failed
  }
};

export interface Options {
  readonly side?: "before" | "after";
  readonly snapshotEvery?: number;
  readonly remember?: number;
  /** Called for each kill that really fell inside a storage call. */
  readonly fired?: () => void;
  /** Faults put in on purpose, to see that the suite sees them. */
  readonly fault?: "no message ids" | "a store that says kept and is not";
}
export const make = (options: Options = {}): Driver => ({
  name: `record${options.side === "after" ? ", killed after the call" : ""}${options.snapshotEvery === undefined ? "" : `, a snapshot every ${options.snapshotEvery}`}`,
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  start: async (dir: string, host: Host): Promise<Running> => {
    let dead = false;
    let armed = Number.POSITIVE_INFINITY;
    let reject: (error: Error) => void = () => undefined;
    const died = new Promise<never>((_, no) => (reject = no));
    died.catch(() => undefined);
    const die = () => {
      dead = true;
      reject(new Error("this copy was killed"));
    };
    const guard = <A, E>(call: Effect.Effect<A, E>): Effect.Effect<A, E> =>
      Effect.suspend(() => {
        if (dead) return Effect.never; // a dead process makes no more calls and answers nobody
        armed -= 1;
        if (armed !== 0) return call;
        options.fired?.();
        if (options.side !== "after") return Effect.suspend(() => (die(), Effect.never));
        return Effect.flatMap(call, () => (die(), Effect.never));
      });
    const guarded = Layer.effect(
      Store.Store,
      Effect.map(Store.Store, (real) =>
        Store.Store.of({
          append: (...args) => guard(options.fault === "a store that says kept and is not" && args[1].text.includes('"archive"') ? Effect.succeed(true) : real.append(...args)),
          read: (...args) => guard(real.read(...args)),
          find: (...args) => guard(real.find(...args)),
          loadSnapshot: (...args) => guard(real.loadSnapshot(...args)),
          saveSnapshot: (...args) => guard(real.saveSnapshot(...args)),
        }),
      ),
    ).pipe(Layer.provide(StoreSql.layer), Layer.provide(SqliteClient.layer({ filename: join(dir, "kalfa.db") })));
    const worktree = Layer.succeed(
      Worktree,
      Worktree.of({ changes: (folder) => Effect.map(Effect.promise(() => host.changes(folder)), (all) => all.map((each) => new Change(each))) }),
    );
    const settings = {
      ...(options.snapshotEvery === undefined ? {} : { snapshotEvery: options.snapshotEvery }),
      ...(options.remember === undefined ? {} : { remember: options.remember }),
    };
    const scope = Effect.runSync(Scope.make());
    const build = Effect.gen(function* () {
      const a = yield* Process.make(NotesImpl, { id: "notes-a", ...settings });
      const b = yield* Process.make(NotesImpl, { id: "notes-b", ...settings });
      // The suite sends `poll` itself, so the timer is set far away. Its first tick finds the suite's empty host.
      const watch = yield* Process.make(WatchImpl({ folder: "repo", every: "1000 days" }), { id: "watch", ...settings });
      const brief = yield* Process.make(BriefImpl, { id: "brief", ...settings });
      const wires = [
        yield* Connection.make(a, brief, { found: "heard" }),
        yield* Connection.make(watch, brief, { changed: "changed" }),
      ];
      return { processes: { "notes-a": a, "notes-b": b, watch, brief } as Record<string, Process.Any>, watch, wires };
    });
    const world = await Effect.runPromise(
      Effect.flatMap(Layer.build(Layer.mergeAll(guarded, worktree)), (context) => Effect.provideContext(build, context)).pipe(Scope.provide(scope)),
    );
    const alive = <A>(work: Promise<A>): Promise<A> => (dead ? died : Promise.race([work, died]));
    const settled = Effect.gen(function* () {
      if ((yield* world.watch.waiting).includes("look")) return false;
      for (const wire of world.wires) if ((yield* wire.behind) > 0) return false;
      return true;
    });
    // The timer's first tick looks at once. It must be over before the suite sets what the host answers.
    const ticked = Effect.map(Stream.runCollect(world.watch.journal.records()), (all) => all.some((record) => record.name === "look"));
    await Effect.runPromise(Effect.repeat(Effect.andThen(Effect.yieldNow, ticked), { until: (done) => done }));
    return {
      send: (process, input) =>
        alive(Effect.runPromise(Effect.asVoid(world.processes[process]!.send(input.tag, input.data, options.fault === "no message ids" ? {} : { id: input.id })))),
      settle: () =>
        alive(
          (async () => {
            const until = Date.now() + 5000;
            while (!dead && !(await Effect.runPromise(settled))) {
              if (Date.now() > until) throw new Error("the world did not settle in 5 seconds");
              await new Promise((resolve) => setImmediate(resolve));
            }
          })(),
        ),
      said: (process) =>
        alive(Effect.runPromise(Effect.map(Stream.runCollect(world.processes[process]!.events()), (all) => all.flatMap(({ event }) => canonical(event))))),
      kill: async () => {
        die();
        await Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined);
      },
      killAtStorageCall: (n) => {
        armed = n;
      },
    };
  },
});
