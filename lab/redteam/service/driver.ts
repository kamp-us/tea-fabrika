/**
 * The adapter from the "service" prototype to the shared black-box suite.
 *
 * What it settles, each a choice to report:
 * - Storage is the prototype's own file store. Every raw `append` and `read` counts as one call, the reads that
 *   `Store.wait` makes included (the builder's own kill tests leave those out of the count).
 * - `poll`: the prototype's Watch has no such input, only a background fiber on the clock. The adapter runs a copy of
 *   Watch with one more input whose handler is the builder's `tell`, word for word, over the builder's `told` states.
 * - `settle` reads the bytes: every event a connection must carry has its input record in the receiver's log, and every
 *   input record has a step that names it.
 */
import * as Fs from "node:fs";
import * as Path from "node:path";

import { Effect, Exit, Schema, Scope } from "effect";

import type { Driver, Said } from "../../conformance/driver.ts";
import { Connection, Process, Program, Step, Store } from "../../contenders/service/kernel/index.ts";
import { Brief, BriefLive } from "../../contenders/service/programs/brief.ts";
import { Notes, NotesLive } from "../../contenders/service/programs/notes.ts";
import { Change, told, Worktree } from "../../contenders/service/programs/watch.ts";

const WatchPoll = Program.make("watch", {
  inputs: { scan: Schema.Struct({}), poll: Schema.Struct({}) },
  events: { scanned: Schema.Struct({ changes: Schema.Array(Change) }), changed: Change },
});
const WatchPollLive = Program.implement(WatchPoll, {
  inputs: {
    scan: Effect.fnUntraced(function* () {
      const host = yield* Worktree;
      const changes = yield* Step.once("scan", Schema.Array(Change), host.changes("repo"));
      yield* WatchPoll.say("scanned", { changes });
    }),
    poll: Effect.fnUntraced(function* () {
      for (const { path, change } of yield* Worktree.use((host) => host.changes("repo"))) {
        if ((yield* told(path)) === change) continue;
        yield* told(path).set(change);
        yield* WatchPoll.say("changed", { path, change });
      }
    }),
  },
});

const note = ({ id, text }: { readonly id: number; readonly text: string }) => ({ id, text });
const canonical = (event: { readonly name: string; readonly payload: any }): Array<Said> => {
  switch (event.name) {
    case "saved":
      return [{ tag: "saved", data: note(event.payload) }];
    case "found":
      return [{ tag: "found", data: { text: event.payload.text, notes: event.payload.notes.map(note) } }];
    case "archived":
    case "missing":
      return [{ tag: event.name, data: { id: event.payload.id } }];
    case "matched":
      return [{ tag: "matched", data: { path: event.payload.path, notes: event.payload.notes.map(note) } }];
    case "scanned":
    case "changed":
    case "unmatched":
    case "repeated":
      return [{ tag: event.name, data: event.payload }];
    default:
      return []; // undone, redone, nothing
  }
};

const wires = [
  { from: "notes-a", event: "found", to: "brief" },
  { from: "watch", event: "changed", to: "brief" },
] as const;

const records = (dir: string, log: string): Array<any> => {
  const file = Path.join(dir, `${log}.jsonl`);
  if (!Fs.existsSync(file)) return [];
  return Fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
};
const settled = (dir: string): boolean => {
  for (const { from, event, to } of wires) {
    const inputs = new Set(records(dir, to).filter((r) => r._tag === "input").map((r) => r.id));
    for (const [index, record] of records(dir, from).entries())
      for (const [at, said] of (record.events ?? []).entries())
        if (said.name === event && !inputs.has(`${from}/${index}/${at}`)) return false;
  }
  for (const log of ["notes-a", "notes-b", "watch", "brief"]) {
    const all = records(dir, log);
    const done = new Set(all.filter((r) => r._tag === "step").map((r) => r.input));
    if (all.some((r) => r._tag === "input" && !done.has(r.id))) return false;
  }
  return true;
};

/** How many storage calls were made in all, for the report. */
export const counted = { calls: 0 };
/** How often a kill armed at the nth call really fired. A kill that never fires proves nothing. */
export const fired: Record<number, number> = {};

export const driver: Driver = {
  name: "service",
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  start: async (dir, host) => {
    let dead = false;
    let armed = Number.POSITIVE_INFINITY;
    let armedAt = 0;
    let fail!: (error: Error) => void;
    const killed = new Promise<never>((_, reject) => (fail = reject));
    killed.catch(() => undefined);
    const die = () => {
      dead = true;
      fail(new Error("this copy was killed"));
    };
    const alive = <A>(run: Promise<A>): Promise<A> => (dead ? killed : Promise.race([run, killed]));

    const inner = await Effect.runPromise(Effect.provide(Store.Store, Store.layerFile(dir)));
    const guard = <A, E>(call: Effect.Effect<A, E>): Effect.Effect<A, E> =>
      Effect.suspend(() => {
        if (dead) return Effect.never;
        counted.calls += 1;
        armed -= 1;
        if (armed > 0) return call;
        fired[armedAt] = (fired[armedAt] ?? 0) + 1;
        die();
        return Effect.never;
      });
    const store = Store.make({
      append: (log, record) => guard(inner.append(log, record)),
      read: (log, from) => guard(inner.read(log, from)),
    });
    const scope = Effect.runSync(Scope.make());
    const worktree = Worktree.of({ changes: (folder) => Effect.promise(() => host.changes(folder)) });
    const open = <A, E>(effect: Effect.Effect<A, E, Store.Store | Scope.Scope | Worktree>): Promise<A> =>
      Effect.runPromise(
        effect.pipe(
          Effect.provideService(Store.Store, store),
          Effect.provideService(Scope.Scope, scope),
          Effect.provideService(Worktree, worktree),
        ),
      );
    const processes: Record<string, Process.Process<any>> = {
      "notes-a": await open(Process.make(NotesLive, "notes-a")),
      "notes-b": await open(Process.make(NotesLive, "notes-b")),
      watch: await open(Process.make(WatchPollLive, "watch")),
      brief: await open(Process.make(BriefLive, "brief")),
    };
    await open(
      Connection.make({ from: { program: Notes, process: "notes-a" }, event: "found", to: { program: Brief, process: "brief" }, input: "heard" }),
    );
    await open(
      Connection.make({ from: { program: WatchPoll, process: "watch" }, event: "changed", to: { program: Brief, process: "brief" }, input: "changed" }),
    );
    const kill = async () => {
      if (!dead) die();
      await Effect.runPromise(Scope.close(scope, Exit.void));
    };
    return {
      send: async (process, input) => {
        await alive(Effect.runPromise(processes[process]!.call(input.tag, input.data, { id: input.id })));
      },
      settle: () =>
        alive(
          (async () => {
            while (!dead && !settled(dir)) await new Promise((next) => setImmediate(next));
          })(),
        ),
      said: async (process) => {
        const events = await alive(Effect.runPromise(processes[process]!.events));
        return events.flatMap((event) => canonical(event as never));
      },
      kill,
      killAtStorageCall: (n) => {
        armed = n;
        armedAt = n;
      },
    };
  },
};
