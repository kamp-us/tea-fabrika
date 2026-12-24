/**
 * What tea's shape gives and costs, against today's generator over named states. The product runs on tea, but its author
 * never sees this shape: `kalfa/program/src/internal/machine.ts` is one fixed machine whose one command, `step`, runs the
 * author's generator. So everything in the first group is what an author on today's product does not have.
 */
import { memoryJournal, memoryStore } from "@demlik/tea/mem";
import { eventSourcedStore } from "@demlik/tea/persistence";
import { schemaMigrate } from "@demlik/tea";
import { run } from "@demlik/tea/effect";
import { Deferred, Effect, Exit, Fiber, Schema, Scope } from "effect";
import { describe, expect, it } from "vitest";

import { random } from "../../../conformance/model.ts";
import { empty, machine as notes, type Model, withUndo } from "../elm/notes.ts";
import { type History } from "../elm/undo.ts";
import { machine as watch } from "../elm/watch.ts";

type Msg = { readonly _tag: "save" | "find"; readonly text: string } | { readonly _tag: "archive"; readonly id: number } | { readonly _tag: "undo" | "redo" };
const step = (held: History<Model>, msg: Msg) => (withUndo as any)[msg._tag](held, msg) as readonly [History<Model>, ReadonlyArray<any>];
const draw = (next: () => number, length: number): ReadonlyArray<Msg> =>
  Array.from({ length }, (_, i): Msg => {
    const roll = next();
    if (roll < 0.4) return { _tag: "save", text: `n${i}` };
    if (roll < 0.5) return { _tag: "find", text: "" };
    if (roll < 0.7) return { _tag: "archive", id: 1 + Math.floor(next() * 10) };
    return { _tag: roll < 0.88 ? "undo" : "redo" };
  });
const start: History<Model> = { now: empty, past: [], future: [] };

describe("what the Elm shape gives an author", () => {
  it("a step is a value: two laws over 100,000 drawn steps, with no runtime, no storage and no clock", () => {
    const begun = performance.now();
    let steps = 0;
    for (let seed = 1; seed <= 2500; seed++) {
      let held = start;
      for (const msg of draw(random(seed), 40)) {
        const before = held;
        const [after, said] = step(held, msg);
        steps++;
        // A stop at this message is the same run as no stop.
        const revived = JSON.parse(JSON.stringify(held));
        if (JSON.stringify(step(revived, msg)) !== JSON.stringify([after, said])) throw new Error(`seed ${seed}: a stop changed the run`);
        // An undo of a step that changed something is the model before it, but for the last id.
        if (msg._tag === "save") {
          const [back] = step(after, { _tag: "undo" });
          if (JSON.stringify(back.now.notes) !== JSON.stringify(before.now.notes)) throw new Error(`seed ${seed}: undo is not the way back`);
        }
        held = after;
      }
    }
    expect(steps).toBe(100_000);
    expect(performance.now() - begun).toBeLessThan(10_000);
  });

  it("Undo cannot miss a field: the model is one value, so a field added later is taken back with no change to Undo", async () => {
    const { undoable } = await import("../elm/undo.ts");
    type Wider = { readonly count: number; readonly secret: number };
    const cells = undoable<Wider>({ keep: 9, carry: (_, back) => back })({
      go: (m: Wider, _: {}): readonly [Wider, []] => [{ count: m.count + 1, secret: m.secret + 10 }, []],
    });
    const [after] = cells.go({ now: { count: 0, secret: 0 }, past: [], future: [] }, {});
    expect(cells.undo(after)[0].now).toEqual({ count: 0, secret: 0 });
  });

  it("a saved model that does not fit is refused before the first message, and one function carries any change of shape", async () => {
    const saved = { notes: [{ id: 1, text: "a", archived: false }], ids: 1 };
    const Next = Schema.Struct({ now: Schema.Struct({ notes: Schema.Array(Schema.Json), last: Schema.Int }), past: Schema.Array(Schema.Json), future: Schema.Array(Schema.Json) });
    const asSchema = { safeParse: (raw: unknown) => (Schema.is(Next)(raw) ? { success: true as const, data: raw as any } : { success: false as const }) };
    const boot = (migrate: any) =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* run(notes, { store: memoryStore(saved as any, migrate), interpret: { say: () => Effect.succeed({}) } } as any) as any;
            return ((yield* (handle as any).ready) as any).getState();
          }),
        ) as Effect.Effect<any>,
      );
    await expect(boot(schemaMigrate(asSchema as any))).rejects.toMatchObject({ _tag: "StoreFailed", cause: { _tag: "store_refused" } });
    // A renamed field (`ids` to `last`) and a new shape around it: the two changes that named states cannot carry.
    const upcast = (raw: any) => ("now" in raw ? raw : { now: { notes: raw.notes, last: raw.ids }, past: [], future: [] });
    expect((await boot(schemaMigrate(asSchema as any, upcast))).now).toEqual({ notes: saved.notes, last: 1 });
  });
});

describe("what the engine gives the runtime, and what the shape does not give", () => {
  const any = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as any }) };
  const life = async (journal: any, look: () => Effect.Effect<any>) => {
    const scope = Effect.runSync(Scope.make());
    const store = eventSourcedStore(journal, { key: "watch", state: any, message: any, command: any } as any);
    const handle: any = await Effect.runPromise(Scope.provide(run(watch, { store, interpret: { look }, onError: () => undefined } as any) as any, scope) as any);
    return { ready: handle.ready as Effect.Effect<any>, stop: () => Effect.runPromise(Scope.close(scope, Exit.void)) };
  };

  it("a command owed when the copy died is asked again by the engine itself, and its answer is folded once", async () => {
    const journal = memoryJournal();
    let asked = 0;
    const reached = Effect.runSync(Deferred.make<void>());
    const first = await life(journal, () => Effect.andThen(Effect.sync(() => void asked++), Effect.andThen(Deferred.succeed(reached, undefined), Effect.never)));
    const a = await Effect.runPromise(first.ready);
    const fiber = Effect.runFork(a.dispatch({ _tag: "poll" }));
    await Effect.runPromise(Deferred.await(reached));
    await first.stop();
    await Effect.runPromise(Effect.exit(Fiber.interrupt(fiber)));
    const second = await life(journal, () => Effect.sync(() => (asked++, [{ path: "a", change: "1" }])));
    const b = await Effect.runPromise(second.ready);
    await Effect.runPromise(b.idle());
    expect(asked).toBe(2);
    expect(b.getState().said).toEqual([{ path: "a", change: "1" }]);
    await second.stop();
  });

  it("a slow command holds the machine just as a slow step does today: the shape alone does not answer T11", async () => {
    const gate = Effect.runSync(Deferred.make<void>());
    const one = await life(memoryJournal(), () => Effect.as(Deferred.await(gate), []));
    const app = await Effect.runPromise(one.ready);
    const slow = Effect.runFork(app.dispatch({ _tag: "poll" }));
    let done = false;
    const quick = Effect.runFork(Effect.tap(app.dispatch({ _tag: "noop" }), () => Effect.sync(() => (done = true))));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(done).toBe(false);
    await Effect.runPromise(Deferred.succeed(gate, undefined));
    await Effect.runPromise(Fiber.await(quick));
    await Effect.runPromise(Fiber.await(slow));
    expect(done).toBe(true);
    await one.stop();
  });
});
