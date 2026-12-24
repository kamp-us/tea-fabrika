/**
 * The eventlog prototype, driven from outside by the shared suite, on a real SQLite file.
 *
 * Storage calls are counted at `Journal`, and each `Journal` call of `layerSql` is exactly one SQL statement outside a
 * transaction (one INSERT, one SELECT), so the count hides no window. A connection's read is counted too.
 *
 * `asBuilt` runs the builder's programs as they are. `settled` changes two steps, through the public surface only, where
 * the builder chose otherwise than the suite: see the comments at `LookingWatch` and `FullListBrief`.
 */
import { join } from "node:path";

import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Schema } from "effect";

import type { Driver, Input, Running, Said } from "../../conformance/driver.ts";
import { layerSql } from "../../contenders/eventlog/journals.ts";
import type { Commit, Entry } from "../../contenders/eventlog/kernel.ts";
import { connect, emit, Journal, program, spawn, step } from "../../contenders/eventlog/kernel.ts";
import { Brief, Heard, Matched, Repeated, Unmatched } from "../../contenders/eventlog/programs/brief.ts";
import { Archived, Found, Missing, Notes, Saved } from "../../contenders/eventlog/programs/notes.ts";
import { Changed, Host, Scanned, Watch } from "../../contenders/eventlog/programs/watch.ts";

/** Builder's choice: one `scan` step says `scanned` AND `changed`. The suite's `scan` only says `scanned`. */
const LookingWatch = program("watch", {
  ...Watch.steps,
  look: step(Schema.Struct({ folder: Schema.String }), {
    gather: ({ folder }) => Host.use((host) => host.changedFiles(folder)),
    decide: ({ folder }, changes) => emit(Scanned({ folder, changes })),
  }),
});
/** Builder's choice: Brief takes the answer to a search as if it were the full list. The suite ignores a search. */
const FullListBrief = program("brief", {
  ...Brief.steps,
  heard: step(Found.schema, ({ text, notes }) => (text === "" ? emit(Heard({ notes })) : Effect.void)),
});

const canonical = (commit: Commit, entry: Entry): Said | undefined => {
  const data = entry.payload as any;
  if (Saved.is(entry)) return { tag: "saved", data };
  if (Found.is(entry)) return { tag: "found", data };
  if (Archived.is(entry)) return { tag: "archived", data };
  if (Missing.is(entry)) return { tag: "missing", data };
  // A poll is the same step as a scan. Its `scanned` is the record of the host's answer, so it is left out here.
  if (Scanned.is(entry)) return commit.input?.startsWith("poll:") ? undefined : { tag: "scanned", data };
  if (Changed.is(entry)) return { tag: "changed", data };
  if (Matched.is(entry)) return { tag: "matched", data };
  if (Unmatched.is(entry)) return { tag: "unmatched", data };
  if (Repeated.is(entry)) return { tag: "repeated", data };
  return undefined;
};

export const make = (name: string, choice: "as built" | "settled", store: "sql" | Layer.Layer<Journal, any, any> = "sql"): Driver => ({
  name,
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  start: async (dir, host) => {
    let dead = false;
    let left = Number.POSITIVE_INFINITY;
    const alive = () => {
      if (dead) throw new Error("this copy was killed");
    };
    /** The kill switch, just before a storage call. */
    const gate = Effect.suspend(() => {
      if (!dead && --left <= 0) dead = true;
      return dead ? Effect.die("killed at a storage call") : Effect.void;
    });
    const journal = Layer.effect(
      Journal,
      Effect.map(Journal, (inner) =>
        Journal.of({
          read: (process, from) => Effect.andThen(gate, inner.read(process, from)),
          append: (process, at, line) => Effect.andThen(gate, inner.append(process, at, line)),
        }),
      ),
    ).pipe(
      Layer.provide(store === "sql" ? layerSql : store),
      Layer.provide(SqliteClient.layer({ filename: join(dir, "journal.sqlite") })),
    ) as Layer.Layer<Journal, any>;
    const services = Layer.succeed(
      Host,
      Host.of({ changedFiles: (folder) => Effect.promise(() => host.changes(folder)) }),
    );
    const runtime = ManagedRuntime.make(Layer.merge(journal, services));
    const world = await runtime.runPromise(
      Effect.gen(function* () {
        const a = yield* spawn(Notes, "notes-a");
        const b = yield* spawn(Notes, "notes-b");
        const watch = yield* spawn(LookingWatch, "watch");
        const brief = yield* spawn(choice === "settled" ? FullListBrief : Brief, "brief");
        const heard = connect({ from: "notes-a", event: Found, to: brief, input: "heard" });
        const changed = connect({ from: "watch", event: Changed, to: brief, input: "changed" });
        return { a, b, watch, brief, pump: Effect.andThen(heard.pump, changed.pump) };
      }),
    );
    // The kernel leaves open who runs `pump` and when. Here: after every step and once at the start, one at a time.
    let pumping: Promise<unknown> = Promise.resolve();
    const pump = () => {
      pumping = pumping.then(() => (dead ? undefined : runtime.runPromise(world.pump).catch(() => undefined)));
    };
    pump();
    const step_ = (process: string, { id, tag, data }: Input): Effect.Effect<unknown, unknown, any> => {
      const input = data as any;
      switch (process) {
        case "notes-a":
          return world.a.send(tag as any, input, id);
        case "notes-b":
          return world.b.send(tag as any, input, id);
        case "watch":
          return tag === "scan" && choice === "settled"
            ? world.watch.send("look", { folder: "repo" }, id)
            : world.watch.send("scan", { folder: "repo" }, tag === "poll" ? `poll:${id}` : id);
        default:
          return world.brief.send(tag as any, input, id);
      }
    };
    const running: Running = {
      send: async (process, input) => {
        alive();
        await runtime.runPromise(step_(process, input) as Effect.Effect<unknown, unknown, Host>);
        alive();
        pump();
      },
      settle: async () => {
        for (let seen: unknown; seen !== pumping; ) {
          seen = pumping;
          await pumping;
        }
        alive();
      },
      said: async (process) => {
        alive();
        // Read past the gate: looking at the record is the suite's act, not the contender's.
        const hold = left;
        left = Number.POSITIVE_INFINITY;
        const lines = await runtime.runPromise(Journal.use((journal) => journal.read(process, 0)));
        left = hold;
        return lines.flatMap((line) => {
          const commit: Commit = JSON.parse(line);
          return commit.events.flatMap((entry) => canonical(commit, entry) ?? []);
        });
      },
      kill: async () => {
        dead = true;
        await pumping.catch(() => undefined);
        await runtime.dispose();
      },
      killAtStorageCall: (n) => {
        left = n;
      },
    };
    return running;
  },
});
