// The stranger's library: an audit trail. A program wraps a step in `trail.kept(what, step)`, and the trail keeps who
// asked, when, which states the step changed, and how it ended. It imports the kernel's public face only.
import { Clock, Effect, Exit, Schema } from "effect";
import { observe, state } from "../../contenders/cluster/kernel.ts";

const Line = Schema.Struct({ at: Schema.Number, what: Schema.String, by: Schema.String, changed: Schema.Array(Schema.String), ended: Schema.String });

export const make = (options?: { readonly name?: string; readonly limit?: number }) => {
  const lines = state(`${options?.name ?? "audit"}/lines`, { schema: Schema.Array(Line), defaultValue: () => [] });
  const kept = (what: string, by: string) => <A, E, R>(step: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const at = yield* Clock.currentTimeMillis;
      const exit = yield* Effect.exit(observe(step));
      const line = Exit.isSuccess(exit)
        ? { at, what, by, changed: [...new Set(exit.value[1].map((w) => w.name))], ended: "ok" }
        : { at, what, by, changed: [], ended: "failed" };
      yield* lines.update((all) => [...all, line].slice(-(options?.limit ?? 1000)));
      if (Exit.isSuccess(exit)) return exit.value[0];
      return yield* Effect.failCause(exit.cause);
    });
  return { kept, lines: lines.get, name: lines.name };
};
