/** Test tools: a journal that can be killed at any call, and a Worktree that answers from a script. */
import { Effect, Layer } from "effect";
import { Journal } from "../kalfa/index.ts";
import { Change, Worktree, WorktreeError } from "../programs/Watch.ts";

export interface Faults {
  /** Storage calls made so far. */
  calls: number;
  /** Die at this call number: `before` loses the call, `after` keeps its bytes and loses the answer. */
  killAt: { readonly call: number; readonly when: "before" | "after" } | undefined;
  readonly log: Array<string>;
}
export const faults = (): Faults => ({ calls: 0, killAt: undefined, log: [] });

/** The lab's storage. `store` is the bytes on disk. A new layer over the same store is a restart. */
export const journal = (store: Journal.MemoryStore, faulty: Faults = faults()): Layer.Layer<Journal.Journal> => {
  const real = Journal.makeMemory(store);
  const guard = <A, E>(name: string, effect: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.suspend(() => {
      const call = ++faulty.calls;
      faulty.log.push(name);
      if (faulty.killAt?.call !== call) return effect;
      const killed = Effect.die(`killed at storage call ${call} (${name}, ${faulty.killAt.when})`);
      return faulty.killAt.when === "before" ? killed : Effect.andThen(effect, killed);
    });
  return Layer.succeed(
    Journal.Journal,
    Journal.Journal.of({
      read: (process) => guard("read", real.read(process)),
      append: (process, seq, line) => guard("append", real.append(process, seq, line)),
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
