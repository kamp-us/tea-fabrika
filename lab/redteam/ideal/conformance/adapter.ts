/**
 * Drives the ideal prototype through the lab's black-box interface, over its own SQL journal on a real SQLite file.
 *
 * What counts as a storage call: `read` (one SELECT) and `append` (one INSERT .. SELECT .. RETURNING, one statement and
 * so one transaction in SQLite). The table is made once when a world starts, before any step, and is not counted.
 * A kill falls before the nth call (the suite's meaning), or with `side: "after"` just after it: the bytes are stored
 * and the answer is lost.
 */
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Context, Duration, Effect, Exit, Layer, Schema, Scope } from "effect";

import type { Driver, Host, Running, Said } from "../../../conformance/driver.ts";
import { Journal, Process, Program, State } from "../../../contenders/ideal/kalfa/index.ts";
import * as JournalSql from "../../../contenders/ideal/kalfa/JournalSql.ts";
import { Brief } from "../../../contenders/ideal/programs/Brief.ts";
import { Notes } from "../../../contenders/ideal/programs/Notes.ts";
import * as Watch from "../../../contenders/ideal/programs/Watch.ts";

/** The builder's Watch with one change: it keeps every path it ever told, where the builder keeps only the last list. */
const told = State.make("watch/told", { schema: Schema.Record(Schema.String, Schema.String), initial: {} });
const WatchKeepsAll = Program.make("watch", {
  scan: Watch.make({ folder: "repo", every: Duration.zero }).inputs.scan,
  poll: Program.input({ payload: Schema.Struct({}), says: [Watch.Changed] }, function* () {
    const changes = yield* (yield* Watch.Worktree).changes("repo");
    const before = yield* State.get(told);
    yield* State.set(told, { ...before, ...Object.fromEntries(changes.map((each) => [each.path, each.change])) });
    return changes.filter((each) => before[each.path] !== each.change).map((each) => new Watch.Changed(each));
  }),
});

const canonical = (event: any): ReadonlyArray<Said> => {
  switch (event._tag) {
    case "saved":
      return [{ tag: "saved", data: { id: event.note.id, text: event.note.text } }];
    case "archived":
      return [{ tag: "archived", data: { id: event.note.id } }];
    case "found":
    case "matched": {
      const { _tag, ...data } = event;
      return [{ tag: _tag, data: { ...data, notes: event.notes.map((n: any) => ({ id: n.id, text: n.text })) } }];
    }
    case "missing":
    case "scanned":
    case "changed":
    case "unmatched":
    case "repeated": {
      const { _tag, ...data } = event;
      return [{ tag: _tag, data }];
    }
    default:
      return []; // undone, redone, nothing-to-undo, nothing-to-redo
  }
};

const routes = [
  { from: "notes-a", event: "found" },
  { from: "watch", event: "changed" },
] as const;

export const make = (options: { readonly name: string; readonly watch: "builder" | "keeps-all"; readonly side: "before" | "after" }): Driver => ({
  name: options.name,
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
        if (options.side === "before") {
          die();
          return Effect.never;
        }
        return Effect.flatMap(call, () => (die(), Effect.never));
      });
    const scope = Effect.runSync(Scope.make());
    const guarded = Layer.effect(
      Journal.Journal,
      Effect.map(Journal.Journal, (real) =>
        Journal.Journal.of({
          read: (process) => guard(real.read(process)),
          append: (process, seq, line) => guard(real.append(process, seq, line)),
        }),
      ),
    ).pipe(Layer.provide(JournalSql.layer), Layer.provide(SqliteClient.layer({ filename: join(dir, "journal.db") })));
    const worktree = Layer.succeed(
      Watch.Worktree,
      Watch.Worktree.of({
        changes: (folder) => Effect.map(Effect.promise(() => host.changes(folder)), (all) => all.map((each) => new Watch.Change(each))),
      }),
    );
    const world = await Effect.runPromise(
      Effect.gen(function* () {
        const context: Context.Context<Journal.Journal | Watch.Worktree> = yield* Layer.build(Layer.mergeAll(guarded, worktree));
        return yield* Effect.gen(function* () {
          const a = yield* Process.make(Notes, { id: "notes-a" });
          const b = yield* Process.make(Notes, { id: "notes-b" });
          const watch =
            options.watch === "builder"
              ? yield* Process.make(Watch.make({ folder: "repo", every: Duration.zero }), { id: "watch" })
              : yield* Process.make(WatchKeepsAll, { id: "watch" });
          const brief = yield* Process.make(Brief, { id: "brief" });
          yield* Process.connect(a, brief, { found: "heard" });
          yield* Process.connect(watch as Process.Process<typeof WatchKeepsAll.inputs>, brief, { changed: "changed" });
          return { "notes-a": a, "notes-b": b, watch, brief } as Record<string, Process.Any>;
        }).pipe(Effect.provideContext(context));
      }).pipe(Scope.provide(scope)),
    );
    const alive = <A>(work: Promise<A>): Promise<A> => (dead ? died : Promise.race([work, died]));
    const settled = Effect.gen(function* () {
      for (const route of routes) {
        const steps = yield* world[route.from]!.history;
        const last = steps.findLast((step) => step.events.some((event: any) => event._tag === route.event));
        if (last === undefined) continue;
        const index = last.events.findLastIndex((event: any) => event._tag === route.event);
        const at = yield* world["brief"]!.position(route.from);
        if (at === undefined || at.seq < last.seq || (at.seq === last.seq && at.index < index)) return false;
      }
      return true;
    });
    // Brief's inputs are Watch's and Notes' event classes, so every sender must add the tag of an event it did not say.
    const tags: Record<string, string> = { changed: "changed", heard: "found" };
    return {
      send: (process, input) => {
        const _tag = process === "brief" ? { _tag: tags[input.tag] } : {};
        const payload = { ..._tag, ...(input.data as object) };
        return alive(Effect.runPromise(Effect.asVoid(world[process]!.deliver(input.tag, payload, { id: input.id }))));
      },
      settle: () =>
        alive(
          (async () => {
            const until = Date.now() + 3000;
            while (!dead && !(await Effect.runPromise(settled))) {
              if (Date.now() > until) throw new Error("the connections did not settle in 3 seconds");
              await new Promise((resolve) => setImmediate(resolve));
            }
          })(),
        ),
      said: (process) =>
        alive(Effect.runPromise(Effect.map(world[process]!.history, (steps) => steps.flatMap((step) => step.events.flatMap(canonical))))),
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
