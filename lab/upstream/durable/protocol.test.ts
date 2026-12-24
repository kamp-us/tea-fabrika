// Probe: how upstream declares "a named, typed protocol of requests", with no cluster, no model and no network.
import { it } from "@effect/vitest";
import { Effect, PrimaryKey, Schema, Stream } from "effect";
import { Tool, Toolkit } from "effect/ai";
import { Rpc, RpcGroup } from "effect/rpc";
import { expect } from "vitest";

it.effect("rpc: an RpcGroup is a map of named requests, each with payload, success and error schemas", () =>
  Effect.gen(function* () {
    const Add = Rpc.make("Add", {
      payload: { id: Schema.String, by: Schema.Int },
      success: Schema.Int,
      error: Schema.String,
      primaryKey: ({ id }) => id,
    });
    const Total = Rpc.make("Total", { success: Schema.Int });
    const Counter = RpcGroup.make(Add, Total);
    // The declaration can be read as data before anything runs.
    expect([...Counter.requests.keys()]).toEqual(["Add", "Total"]);
    const payload = Schema.decodeUnknownSync(Add.payloadSchema)({ id: "m1", by: 2 });
    expect(PrimaryKey.value(payload as unknown as PrimaryKey.PrimaryKey)).toBe("m1");

    let total = 0;
    const handlers = Counter.toLayer({ Add: ({ by }) => Effect.sync(() => (total += by)), Total: () => Effect.succeed(total) });
    const out = yield* Effect.gen(function* () {
      const add = yield* Counter.accessHandler("Add");
      return yield* add({ id: "m1", by: 2 } as never, {} as never);
    }).pipe(Effect.provide(handlers));
    expect(out).toBe(2);
  }),
);

it.effect("ai: a Toolkit is the same idea for tools, with parameters, success and failure schemas", () =>
  Effect.gen(function* () {
    const Lookup = Tool.make("Lookup", {
      description: "Looks a word up",
      parameters: Schema.Struct({ word: Schema.String }),
      success: Schema.String,
    });
    const kit = Toolkit.make(Lookup);
    expect(Object.keys(kit.tools)).toEqual(["Lookup"]);
    const withHandlers = yield* kit.pipe(Effect.provide(kit.toLayer({ Lookup: ({ word }) => Effect.succeed(word.toUpperCase()) })));
    const answers = yield* Stream.runCollect(yield* withHandlers.handle("Lookup", { word: "tea" }));
    expect(answers.at(-1)?.result).toBe("TEA");
  }),
);

it.effect("schema: toDifferJsonPatch gives a patch between two states, and the reverse diff is an undo", () =>
  Effect.sync(() => {
    const State = Schema.Struct({ total: Schema.Int, tags: Schema.Array(Schema.String) });
    const differ = Schema.toDifferJsonPatch(State);
    const before = { total: 1, tags: ["a"] };
    const after = { total: 3, tags: ["a", "b"] };
    const patch = differ.diff(before, after);
    const undo = differ.diff(after, before); // there is no inverse function: the undo is a second diff
    expect(differ.patch(before, patch)).toEqual(after);
    expect(differ.patch(after, undo)).toEqual(before);
    expect(JSON.parse(JSON.stringify(patch))).toEqual(patch); // a patch is plain JSON, so it can be stored
  }),
);
