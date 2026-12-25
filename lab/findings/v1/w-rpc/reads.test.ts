/**
 * Experiment 4. Three ways to say "this one is a read": a second group (candidate 2), an annotation, a middleware.
 * Checked by the compiler for the most part.
 */
import { Context, Effect, type Layer, Schema } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";
import { describe, expect, it } from "vitest";

import type { State, Step } from "../../../candidates/joined/kalfa/index.ts";

type InStep = Step.CurrentStep | State.CurrentProcess;
declare const write: (text: string) => Effect.Effect<number, never, InStep>;
declare const look: (word: string) => Effect.Effect<Array<number>, never, State.CurrentProcess>;
const save = Rpc.make("save", { payload: { text: Schema.String }, success: Schema.Int });
const find = Rpc.make("find", {
  payload: { word: Schema.String },
  success: Schema.Array(Schema.Int),
});
type Needs<L> = L extends Layer.Layer<any, any, infer R> ? R : never;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const yes = <T extends true>() => undefined as unknown as T;

// ---- A. an annotation: one group, and the type knows nothing ----
const ReadOnly = Context.Reference<boolean>("kalfa/ReadOnly", { defaultValue: () => false });
const marked = find.annotate(ReadOnly, true);
// The marked Rpc and the plain one have the same type: nothing at compile time can tell a read from an input.
yes<Same<typeof marked, typeof find>>();
const byAnnotation = RpcGroup.make(save, marked);
// COUNTEREXAMPLE: a read that writes compiles.
byAnnotation.toLayer({
  save: ({ text }) => write(text),
  find: ({ word }) => Effect.as(write(word), []),
});

// ---- B. a middleware: one group, and the type knows ----
class KalfaStep extends RpcMiddleware.Service<KalfaStep, { provides: InStep }>()("KalfaStep") {}
class KalfaRead extends RpcMiddleware.Service<KalfaRead, { provides: State.CurrentProcess }>()(
  "KalfaRead",
) {}
const byMiddleware = RpcGroup.make(save.middleware(KalfaStep), find.middleware(KalfaRead));
const honest = byMiddleware.toLayer({
  save: ({ text }) => write(text),
  find: ({ word }) => look(word),
});
yes<Same<Needs<typeof honest>, never>>();
const cheat = byMiddleware.toLayer({
  save: ({ text }) => write(text),
  find: ({ word }) => Effect.as(write(word), []),
});
// A read that writes leaves the step in the Layer's needs, so it cannot be given to a host that takes `never`.
yes<Same<Needs<typeof cheat>, Step.CurrentStep>>();
// @ts-expect-error a read that writes
const _refused: Layer.Layer<any, never, never> = cheat;

// ---- C. a second group (candidate 2): the type knows, and the caller has two things to hold ----
const inputs = RpcGroup.make(save.middleware(KalfaStep));
const reads = RpcGroup.make(find.middleware(KalfaRead));
// Upstream's `merge` makes one group of the two for a caller who wants one client.
const both = inputs.merge(reads);
yes<Same<RpcGroup.Rpcs<typeof both>, RpcGroup.Rpcs<typeof byMiddleware>>>();

describe("reads", () => {
  it("each mark can be read at run time, so a host can send a read to `view` and an input to `send`", () => {
    const kind = (group: RpcGroup.RpcGroup<any>) =>
      Object.fromEntries(
        [...group.requests.values()].map((rpc: any) => [
          rpc._tag,
          Context.get(rpc.annotations, ReadOnly) || rpc.middlewares.has(KalfaRead)
            ? "read"
            : "input",
        ]),
      );
    expect(kind(byAnnotation)).toEqual({ save: "input", find: "read" });
    expect(kind(byMiddleware)).toEqual({ save: "input", find: "read" });
    expect(kind(both)).toEqual({ save: "input", find: "read" });
  });
});
void _refused;
