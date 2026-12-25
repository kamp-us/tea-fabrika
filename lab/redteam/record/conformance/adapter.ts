/**
 * My own adapter from "record" to the shared suite. It shares no code with the builder's: another store (`LogStore`), a
 * count of storage calls taken inside that store, a third kind of kill that tears a write, and a world that is dropped
 * and not closed.
 */
import { Effect, Exit, Scope, Stream } from "effect";
import type { Driver, Said } from "../../../conformance/driver.ts";
import { Connection, Process } from "../../../candidates/record/program/index.ts";
import { BriefImpl } from "../../../candidates/record/programs/Brief.ts";
import { NotesImpl } from "../../../candidates/record/programs/Notes.ts";
import { Change, WatchImpl, Worktree } from "../../../candidates/record/programs/Watch.ts";
import { Store } from "../../../candidates/record/state/index.ts";
import * as LogStore from "./LogStore.ts";

const brief = (note: any) => ({ id: note.id, text: note.text });
const plain: Record<string, (event: any) => unknown> = {
  saved: (e) => brief(e.note),
  archived: (e) => ({ id: e.note.id }),
  missing: (e) => ({ id: e.id }),
  found: (e) => ({ text: e.text, notes: e.notes.map(brief) }),
  matched: (e) => ({ path: e.path, notes: e.notes.map(brief) }),
  unmatched: (e) => ({ path: e.path }),
  repeated: (e) => ({ path: e.path }),
  changed: (e) => ({ path: e.path, change: e.change }),
  scanned: (e) => ({ changes: e.changes.map((c: any) => ({ path: c.path, change: c.change })) }),
};

export const make = (options: { readonly side: LogStore.Side; readonly snapshotEvery?: number; readonly remember?: number; readonly fired?: () => void }): Driver => ({
  name: `record on a log file, kills ${options.side}, snapshot every ${options.snapshotEvery ?? 1000}`,
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  start: async (dir, host) => {
    let gone!: (error: Error) => void;
    const death = new Promise<never>((_, no) => (gone = no));
    death.catch(() => undefined);
    const fuse: LogStore.Fuse = { dead: false, armed: Number.POSITIVE_INFINITY, side: options.side, blown: () => (options.fired?.(), gone(new Error("killed"))) };
    const scope = Effect.runSync(Scope.make());
    const settings = { snapshotEvery: options.snapshotEvery ?? 1000, remember: options.remember ?? 1000 };
    const world = await Effect.runPromise(
      Effect.gen(function* () {
        const a = yield* Process.make(NotesImpl, { id: "notes-a", ...settings });
        const b = yield* Process.make(NotesImpl, { id: "notes-b", ...settings });
        // The timer's first tick looks once at the suite's empty host. It must be over before the first operation.
        const watch = yield* Process.make(WatchImpl({ folder: "repo", every: "900 days" }), { id: "watch", ...settings });
        const brief = yield* Process.make(BriefImpl, { id: "brief", ...settings });
        const wires = [yield* Connection.make(a, brief, { found: "heard" }), yield* Connection.make(watch, brief, { changed: "changed" })];
        const first = Effect.map(Stream.runCollect(watch.journal.records()), (all) => all.some((record) => record.name === "look"));
        while (!(yield* first)) yield* Effect.sleep(1);
        return { all: { "notes-a": a, "notes-b": b, watch, brief } as Record<string, Process.Any>, wires };
      }).pipe(
        Effect.provideService(Store.Store, LogStore.make(dir, fuse)),
        Effect.provideService(Worktree, Worktree.of({ changes: (folder) => Effect.map(Effect.promise(() => host.changes(folder)), (all) => all.map((each) => new Change(each))) })),
        Scope.provide(scope),
      ),
    );
    const run = <A, E>(effect: Effect.Effect<A, E>) => (fuse.dead ? death : Promise.race([Effect.runPromise(effect), death]));
    return {
      send: (process, { data, id, tag }) => run(Effect.asVoid(world.all[process]!.send(tag, data, { id }))),
      settle: () =>
        run(
          Effect.gen(function* () {
            for (;;) {
              const looking = (yield* world.all["watch"]!.waiting).includes("look");
              const behind = yield* Effect.forEach(world.wires, (wire) => wire.behind);
              if (!looking && behind.every((n) => n === 0)) return;
              yield* Effect.promise(() => new Promise((done) => setImmediate(done)));
            }
          }),
        ),
      said: (process) => run(Effect.map(Stream.runCollect(world.all[process]!.events()), (all): ReadonlyArray<Said> => all.flatMap(({ event }) => (event._tag in plain ? [{ tag: event._tag, data: plain[event._tag]!(event) }] : [])))),
      kill: async () => {
        fuse.dead = true;
        gone(new Error("killed"));
        void Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined); // only to free the fibers: the store is dead
      },
      killAtStorageCall: (n) => void (fuse.armed = n),
    };
  },
});
