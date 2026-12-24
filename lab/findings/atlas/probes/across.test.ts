// The same small programs in all eight prototypes, and in the candidate of `synthesis/`. Each test records what a model does and pins it, so that a row of
// the atlas is a run and not a reading. A line in `expected` is an observation, not a judgment.
import { Effect, Fiber, Schema } from "effect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { load, names as prototypes } from "../uniform/index.ts";
import type { Copy, Home, Model } from "../uniform/model.ts";

const home = (): Home => ({ kind: "sqlite", file: join(mkdtempSync(join(tmpdir(), "atlas-probe-")), "p.sqlite") });
/**
 * What a send came to: `ok`, `failed` (any failure or defect), or `no answer` within the time. The send goes on in a
 * fiber of its own: a caller that gave up by interrupting would withdraw a stored message in the cluster models.
 */
const outcome = (effect: Effect.Effect<unknown, any>, millis = 1500) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkDetach(Effect.exit(effect), { startImmediately: true });
    const exit = yield* Effect.timeoutOption(Fiber.join(fiber), millis);
    return exit._tag === "None" ? "no answer" : exit.value._tag === "Success" ? "ok" : "failed";
  });
const names = [...prototypes, "candidate"];
const run = <A>(effect: Effect.Effect<A, any>) => Effect.runPromise(effect);
const table: Record<string, Record<string, unknown>> = {};
const note = (probe: string, model: string, seen: unknown) => ((table[probe] ??= {})[model] = seen);
afterAll(() => {
  for (const [probe, rows] of Object.entries(table)) {
    console.log(`\n## ${probe}`);
    for (const name of names) console.log(`${name.padEnd(9)} ${JSON.stringify(rows[name])}`);
  }
});

const probes: Record<string, (model: Model) => Promise<unknown>> = {
  // Two libraries that never heard of each other both keep a counter called "count" with the same schema.
  "one name, one schema": async (model) => {
    const a = model.state("shared", Schema.Number, 0);
    const b = model.state("shared", Schema.Number, 0);
    let read: unknown = "nothing";
    const answers = await run(
      model.life(home(), { a: Effect.asVoid(a.set(5)), b: Effect.asVoid(Effect.tap(b.get, (v) => Effect.sync(() => (read = v)))) }, (copy) =>
        Effect.gen(function* () {
          return [yield* outcome(copy.send("a", "1")), yield* outcome(copy.send("b", "2"))];
        }),
      ),
    ).catch((error) => ({ refusedBeforeItStarts: String(error) }));
    return { answers, secondLibraryReads: read };
  },
  // The same, but one holds a number and the other text.
  "one name, two schemas": async (model) => {
    const a = model.state<number>("shared", Schema.Number, 0);
    const b = model.state<string>("shared", Schema.String, "mine");
    let read: unknown = "nothing";
    const answers = await run(
      model.life(home(), { a: Effect.asVoid(a.set(5)), b: Effect.asVoid(Effect.tap(b.get, (v) => Effect.sync(() => (read = v)))) }, (copy) =>
        Effect.gen(function* () {
          return [yield* outcome(copy.send("a", "1")), yield* outcome(copy.send("b", "2"))];
        }),
      ),
    ).catch((error) => ({ refusedBeforeItStarts: String(error) }));
    return { answers, secondLibraryReads: read };
  },
  // New code adds a field. Old code reads, changes something else and writes. New code looks for its field.
  "old code after new code": async (model) => {
    const Old = Schema.Struct({ text: Schema.String });
    const New = Schema.Struct({ text: Schema.String, color: Schema.optionalKey(Schema.String) });
    const disk = home();
    let color: unknown;
    let after = model.state<typeof New.Type>("note", New, { text: "" });
    const first = await run(model.life(disk, { save: Effect.asVoid(after.set({ text: "tea", color: "red" })) }, (copy) => outcome(copy.send("save", "1"))));
    const before = model.state<typeof Old.Type>("note", Old, { text: "" });
    const second = await run(
      model.life(disk, { edit: Effect.asVoid(Effect.flatMap(before.get, (v) => before.set({ ...v, text: "milk" }))) }, (copy) => outcome(copy.send("edit", "2"))),
    );
    after = model.state<typeof New.Type>("note", New, { text: "" });
    await run(
      model.life(disk, { look: Effect.asVoid(Effect.tap(after.get, (v) => Effect.sync(() => (color = v.color ?? "gone")))) }, (copy) => outcome(copy.send("look", "3"))),
    );
    return { answers: [first, second], color };
  },
  // A handler with a bug: it throws. Then an innocent input. Then the program is restarted with the bug fixed.
  "a step that dies": async (model) => {
    const disk = home();
    let boom = 0;
    const bad = Effect.suspend(() => {
      boom++;
      return Effect.die(new Error("bug"));
    });
    const first = await run(
      model.life(disk, { bad, bump: model.bump }, (copy) =>
        Effect.gen(function* () {
          const dies = yield* outcome(copy.send("bad", "1"));
          return { dies, next: yield* outcome(copy.send("bump", "2"), 2500) };
        }),
      ),
    ).catch((error) => ({ life: String(error).slice(0, 60) }));
    const fixed = await run(
      model.life(disk, { bad: model.bump, bump: model.bump }, (copy) => Effect.andThen(Effect.sleep(300), outcome(copy.send("bad", "1"), 2500))),
    ).catch((error) => ({ life: String(error).slice(0, 60) }));
    return { ...first, triedAgainByItself: boom > 1, sameIdAfterTheFix: fixed };
  },
  // A typed failure that would pass the second time. The sender sends the same id again.
  "a typed failure, sent again": async (model) => {
    let tries = 0;
    const picky = Effect.suspend(() => (++tries === 1 ? Effect.fail("not now") : model.bump));
    const answers = await run(
      model.life(home(), { picky }, (copy) =>
        Effect.gen(function* () {
          return [yield* outcome(copy.send("picky", "1")), yield* outcome(copy.send("picky", "1"))];
        }),
      ),
    );
    return { answers, ran: tries };
  },
  // The sender is told nothing and dies with the process while the step waits. Nobody sends the input again.
  "the input when nobody sends it again": async (model) => {
    const disk = home();
    let total: unknown = "unread";
    // An outside wait that never ends in the first life. Interrupting the life is the process going away.
    await run(Effect.ignore(model.life(disk, { bump: Effect.andThen(Effect.never, model.bump) }, (copy) => Effect.timeoutOption(copy.send("bump", "1"), 400))).pipe(Effect.timeoutOption(6000)));
    await run(
      model
        .life(disk, { bump: model.bump, look: Effect.asVoid(Effect.tap(model.total, (n) => Effect.sync(() => (total = n)))) }, (copy) =>
          Effect.andThen(Effect.sleep(800), outcome(copy.send("look", "2"), 2500)),
        )
        .pipe(Effect.timeoutOption(9000)),
    );
    return { stepsDone: total };
  },
  // A frozen machine and its replacement: two live copies of one process on one store take turns.
  "two live copies": async (model) => {
    const disk = home();
    const inputs = { bump: model.bump };
    const answers = await run(
      model.life(disk, inputs, (a: Copy) =>
        Effect.gen(function* () {
          const one = yield* outcome(a.send("bump", "a1"));
          return yield* model.life(disk, inputs, (b) =>
            Effect.gen(function* () {
              const two = yield* outcome(b.send("bump", "b1"), 3000);
              const three = yield* outcome(a.send("bump", "a2"), 3000);
              const four = yield* outcome(b.send("bump", "b2"), 3000);
              return [one, two, three, four];
            }),
          );
        }),
      ),
    );
    let total: unknown;
    await run(model.life(disk, { look: Effect.asVoid(Effect.tap(model.total, (n) => Effect.sync(() => (total = n)))) }, (copy) => outcome(copy.send("look", "z"), 3000)));
    return { answers, counted: total };
  },
};

describe.each(names)("%s", (name) => {
  for (const [probe, body] of Object.entries(probes))
    it(
      probe,
      async () => {
        const seen = await body(await load(name));
        note(probe, name, seen);
        expect(seen).toMatchSnapshot();
      },
      60_000,
    );
});
