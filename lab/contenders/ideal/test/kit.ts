/** Test tools: a journal that can be killed at any call, and a Worktree that answers from a script. */
import { Effect, Layer } from "effect";
import { Journal, Process, type Program } from "../kalfa/index.ts";
import { Change, Worktree, WorktreeError } from "../programs/Watch.ts";

export interface Faults {
  /** Storage calls made so far. */
  calls: number;
  /** Die at this call number: `before` loses the call, `after` keeps its bytes and loses the answer. */
  killAt: { readonly call: number; readonly when: "before" | "after" } | undefined;
  readonly log: Array<string>;
  /** True once killed: a dead process makes no more storage calls. */
  dead: boolean;
  /** Runs inside each append, before the bytes are stored. */
  beforeAppend: Effect.Effect<void>;
}
export const faults = (): Faults => ({ calls: 0, killAt: undefined, log: [], dead: false, beforeAppend: Effect.void });

/** The lab's storage. `store` is the bytes on disk. A new layer over the same store is a restart. */
export const journal = (store: Journal.MemoryStore, faulty: Faults = faults()): Layer.Layer<Journal.Journal> => {
  const real = Journal.makeMemory(store);
  const guard = <A, E>(name: string, effect: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.suspend(() => {
      if (faulty.dead) return Effect.die("this process is dead");
      const call = ++faulty.calls;
      faulty.log.push(name);
      if (faulty.killAt?.call !== call) return effect;
      const killed = Effect.suspend(() => {
        faulty.dead = true;
        return Effect.die(`killed at storage call ${call} (${name})`);
      });
      return faulty.killAt.when === "before" ? killed : Effect.andThen(effect, killed);
    });
  return Layer.succeed(
    Journal.Journal,
    Journal.Journal.of({
      read: (process) => guard("read", real.read(process)),
      append: (process, seq, line) => guard("append", Effect.andThen(Effect.suspend(() => faulty.beforeAppend), real.append(process, seq, line))),
    }),
  );
};

export interface Host {
  changes: ReadonlyArray<{ readonly path: string; readonly change: string }>;
  asked: number;
  /** Runs inside each call, after it is counted and before it answers. */
  during: Effect.Effect<void>;
  fail: boolean;
}
export const host = (changes: Host["changes"] = []): Host => ({ changes, asked: 0, during: Effect.void, fail: false });
export const worktree = (scripted: Host): Layer.Layer<Worktree> =>
  Layer.succeed(
    Worktree,
    Worktree.of({
      changes: () =>
        Effect.suspend(() => {
          scripted.asked++;
          return Effect.andThen(
            scripted.during,
            scripted.fail
              ? Effect.fail(new WorktreeError({ message: "the host could not scan" }))
              : Effect.succeed(scripted.changes.map((each) => new Change(each))),
          );
        }),
    }),
  );

/** Starts a process over stored bytes. Calling it again with the same store is a restart. */
export const start = <const Ins extends Program.Inputs, R = never>(
  program: Program.Program<Ins>,
  id: string,
  store: Journal.MemoryStore,
  options: { readonly faults?: Faults; readonly layer?: Layer.Layer<R> } = {},
) =>
  Process.make(program, { id }).pipe(
    Effect.provide(Layer.mergeAll(journal(store, options.faults), options.layer ?? (Layer.empty as Layer.Layer<R>))),
  );

/** The tags of every event a process has said, in order. */
export const said = (process: Process.Any) =>
  Effect.map(process.history, (steps) =>
    steps.flatMap((step) => step.events.map((event) => (event as { readonly _tag: string })._tag)),
  );

/** Waits until a process has committed `count` steps. */
export const settle = (process: Process.Any, count: number) =>
  Effect.gen(function* () {
    while ((yield* process.history).length < count) yield* Effect.yieldNow;
  });
