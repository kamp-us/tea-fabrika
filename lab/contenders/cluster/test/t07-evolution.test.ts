// T7: what happens to stored state when the code changes. Each "version" is a state made again under the same name.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { restore, state } from "../kernel.ts";
import { peek } from "./app.ts";
import { Lab, labApp, steps } from "./lab.ts";
import { tmpFile } from "./util.ts";

const V1 = Schema.Struct({ id: Schema.Int, text: Schema.String });
const v1 = state("notes", { schema: Schema.Array(V1), defaultValue: () => [] });

it.live("T7: evolution of a state's schema, name and shape", () =>
  Effect.gen(function* () {
    const lab = (yield* Lab.client)("lab");
    let k = 0;
    const run = (name: string, step: Effect.Effect<unknown, never, any>) => {
      steps.set(name, step);
      return lab.run({ key: `k${k++}`, step: name }).pipe(Effect.exit, Effect.timeoutOption("3 seconds"));
    };
    yield* run("write-v1", v1.set([{ id: 1, text: "old" }]));

    // (a) a field is added. Optional: old data reads. Required: old data does not decode, the step dies.
    const Optional = Schema.Struct({ ...V1.fields, tag: Schema.optional(Schema.String) });
    const optional = state("notes", { schema: Schema.Array(Optional), defaultValue: () => [] });
    const a1 = yield* run("a-optional", optional.get);
    expect(a1._tag === "Some" && a1.value._tag === "Success" && a1.value.value).toEqual([{ id: 1, text: "old" }]);
    const Required = Schema.Struct({ ...V1.fields, tag: Schema.String });
    const a2 = yield* run("a-required", state("notes", { schema: Schema.Array(Required), defaultValue: () => [] }).get);
    console.log("T7a required field, old data:", a2._tag === "None" ? "no reply in 3 s" : a2.value._tag);
    expect(a2._tag === "Some" && a2.value._tag === "Success").toBe(false);

    // (e) old code meets new data: it reads, and on its next write it drops the field it does not know
    yield* run("write-v2", optional.set([{ id: 1, text: "old", tag: "keep me" }]));
    yield* run("old-code-writes", v1.update((all) => all));
    expect(yield* peek("Lab/lab/notes")).toEqual([{ id: 1, text: "old" }]); // the tag is gone, silently

    // (c) a list becomes a map by id: the schema takes both shapes, the code folds the old one
    const ById = Schema.Record(Schema.String, V1);
    const both = state("notes", { schema: Schema.Union([ById, Schema.Array(V1)]), defaultValue: () => ({}) });
    const byId = Effect.map(both.get, (v) => (Array.isArray(v) ? Object.fromEntries(v.map((n) => [String(n.id), n])) : v));
    const c = yield* run("c-map", Effect.flatMap(byId, (m) => Effect.as(both.set(m), m)));
    expect(c._tag === "Some" && c.value._tag === "Success" && c.value.value).toEqual({ "1": { id: 1, text: "old" } });

    // (b) a new name: nothing links the two names. A hand-written step moves the value.
    const renamed = state("notesById", { schema: ById, defaultValue: () => ({}) });
    const empty = yield* run("b-new-name", renamed.get);
    expect(empty._tag === "Some" && empty.value._tag === "Success" && empty.value.value).toEqual({}); // looks new
    yield* run("b-move", Effect.gen(function* () {
      yield* renamed.set((yield* byId) as typeof ById.Type);
      yield* restore("notes", undefined);
    }));
    expect(yield* peek("Lab/lab/notesById")).toEqual({ "1": { id: 1, text: "old" } });

    // (d) a state is removed from the code: its row stays, nothing reads it, nothing breaks, nothing cleans it
    expect(yield* peek("Lab/lab/notes")).toBeUndefined(); // only because the move above removed it by hand
  }).pipe(Effect.provide(labApp(tmpFile()))), 60_000);

it.live("Law 1: a stop between every two messages gives the same state as no stop", () => {
  const script = (lab: (o: { key: string; step: string }) => Effect.Effect<unknown, unknown>) =>
    ["one", "two", "three", "four"].map((key) => lab({ key, step: "law1" }));
  const count = state("law1/count", { schema: Schema.Int, defaultValue: () => 0 });
  const words = state("law1/words", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
  steps.set("law1", Effect.gen(function* () {
    const n = yield* count.update((n) => n + 1);
    yield* words.update((all) => [...all, `w${n}`]);
  }));
  const look = Effect.all([peek("Lab/lab/law1/count"), peek("Lab/lab/law1/words")]);
  const straight = Effect.gen(function* () {
    const lab = (yield* Lab.client)("lab");
    yield* Effect.all(script((o) => lab.run(o)));
    return yield* look;
  }).pipe(Effect.provide(labApp(tmpFile())));
  const file = tmpFile();
  const stopping = Effect.gen(function* () {
    for (let i = 0; i < 4; i++) {
      yield* Effect.gen(function* () {
        const lab = (yield* Lab.client)("lab");
        yield* script((o) => lab.run(o))[i]!;
      }).pipe(Effect.provide(labApp(file))); // a new runner for every message, on the same file
    }
    return yield* look.pipe(Effect.provide(labApp(file)));
  });
  return Effect.gen(function* () {
    expect(yield* stopping).toEqual(yield* straight);
  });
});
