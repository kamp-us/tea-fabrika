// What the fresh reviewer found, kept as laws that say what each form does. V1 to V3: the nearest thing to a refusal that ordinary public code
// can build on main. E1 to E4: what the general end of patch 2 lets in, where main's closed class has no such hole.
import { expect, it } from "@effect/vitest";
import { Clock, Context, Effect, Redacted, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Program, Tool } from "../../src/index.ts";
import { Guard } from "../../src/internal/guard.ts";
import type { Opened } from "../../src/Journal.ts";
import { live } from "../../src/laws/support.test-support.ts";
import {
  cutAt,
  drive,
  ended,
  FORM,
  hostGuard,
  memoryText,
  open,
  readFrom,
  refill,
  textOf,
  write,
} from "./desk.ts";

const general = FORM === "general-end";
const done = Schema.Struct({ n: Schema.Int }).annotate({ final: true });
/** A program's own bare end. */
const over = Schema.Struct({}).annotate({ final: true });
const declaration = Program.make("asker", {
  args: {},
  outputs: { n: Schema.Int },
  startup: { actions: [] },
  needs: [],
  inputs: { go: Schema.Int.annotate({ actions: [] }) },
  events: { done, over },
});
type Step = () => Effect.Effect<unknown, unknown, any>;
const bound = (step: Step) =>
  Result.getOrThrow(
    Program.bind({
      declaration,
      implementation: Program.implement(declaration, {
        inputs: { go: () => step() as Effect.Effect<void> },
        outputs: () => Effect.succeed({ n: 0 }),
      } as never),
    } as never) as Result.Result<any, never>,
  )();
const go = (id: string) =>
  Program.deliver({ _tag: "go", data: 1 } as const, {
    id: Program.DeliveryId.make(id),
    metadata: { sender: "ada" },
  });
const admitted = (rows: readonly string[]) => rows.some((row) => row.includes('"id":"one"'));

// ---- the nearest public way

/** A private box a host would have to build: a reason under the delivery it answers. */
class Reasons extends Context.Service<
  Reasons,
  { readonly put: (id: string, reason: string) => Effect.Effect<void> }
>()("probe/Reasons") {}
const box = () => {
  const kept = new Map<string, Set<string>>();
  const put = (id: string, reason: string) =>
    Effect.sync(() => void kept.set(id, (kept.get(id) ?? new Set()).add(reason)));
  return { kept, service: Reasons.of({ put }) };
};
const tell = Tool.make("tell", {
  parameters: Schema.Struct({ id: Schema.String, reason: Schema.String }),
  success: Schema.Null,
  execute: ({ id, reason }) =>
    Effect.flatMap(Reasons, (reasons) => Effect.as(reasons.put(id, reason), null)),
});
/** One tool use for each try, with the time inside the saved answer, so that a replay decides as the first run did. */
const nearest = (provider: (id: string) => Effect.Effect<string>): Step => {
  const once = Tool.make("try", {
    parameters: Schema.String,
    success: Schema.Struct({ answer: Schema.String, at: Schema.Int }),
    execute: (id) =>
      Effect.flatMap(Clock.currentTimeMillis, (at) =>
        Effect.map(provider(id), (answer) => ({ answer, at })),
      ),
  });
  return () =>
    Effect.gen(function* () {
      const { id } = yield* Program.Step;
      let end: number | undefined;
      for (let delay = 100; ; delay = Math.min(delay * 1.5, 5000)) {
        const { answer, at } = yield* once(id);
        end ??= at + 60_000;
        if (answer === "done") return yield* Program.emit(declaration, "done", { n: 1 });
        if (answer !== "unavailable" || at >= end) {
          yield* tell({ id, reason: answer });
          return yield* Program.emit(declaration, "over", {});
        }
        const now = yield* Clock.currentTimeMillis;
        yield* Effect.sleep(Math.max(0, Math.min(Math.round(delay), end - now)));
      }
    });
};
it.effect(
  "V1 at every cut: one end, no write, a bare event, and the reason in the host's own box alone",
  () =>
    Effect.gen(function* () {
      for (const reason of ["denied", "invalid", "unavailable"])
        for (const after of [false, true])
          for (let k = 1; ; k++) {
            const law = [reason, after, k].join(" ");
            const { kept, service } = box();
            const life = (place: Opened, ids: readonly string[]) =>
              drive(
                live(bound(nearest(() => Effect.succeed(reason))), place, ids.map(go)).pipe(
                  Effect.provideService(Reasons, service),
                ),
              );
            const memory = memoryText();
            const { place, state } = cutAt(yield* open(memory), k, after);
            yield* life(place, ["one"]);
            const sent = admitted(yield* textOf(memory));
            yield* life(yield* open(memory), sent ? [] : ["one"]);
            expect(ended(yield* textOf(memory)), law).toEqual([
              { writes: {}, finish: true, events: [{ _tag: "ending", name: "over", data: {} }] },
            ]);
            expect([...kept], law).toEqual([["one", new Set([reason])]]);
            if (!state.cut) break;
          }
    }),
);
it.effect("V2 that way has neither of the holes of W7 and W8", () =>
  Effect.gen(function* () {
    const provider = { calls: 0, work: new Set<string>() };
    const step = nearest((id) =>
      Effect.sync(() => {
        if (++provider.calls < 3 && provider.work.size === 0) return "unavailable";
        provider.work.add(id);
        return "done";
      }),
    );
    let rows: readonly string[] = [];
    for (let k = 1; provider.work.size === 0; k++) {
      provider.calls = 0;
      const memory = memoryText();
      yield* drive(live(bound(step), cutAt(yield* open(memory), k, false).place, [go("one")]));
      rows = yield* textOf(memory);
    }
    yield* TestClock.adjust("2 minutes");
    const memory = yield* refill(rows);
    yield* drive(live(bound(step), yield* open(memory), []));
    expect(ended(yield* textOf(memory))).toMatchObject([{ events: [{ name: "done" }] }]);
    expect([...provider.work]).toEqual(["one"]);
  }),
);
it.effect(
  "V3 what it still lacks: it shows an output, is saved as an answer, is reported to nobody, and stays open when access is lost",
  () =>
    Effect.gen(function* () {
      const { service } = box();
      const memory = memoryText();
      const life = yield* drive(
        live(bound(nearest(() => Effect.succeed("denied"))), yield* open(memory), [go("one")]).pipe(
          Effect.provideService(Reasons, service),
        ),
      );
      // For main's refusal, S1 and RF1 hold: no output, `refused` in the record, and one report.
      expect(life?.outputs).toEqual([{ n: 0 }]);
      expect(ended(yield* textOf(memory))[0].refused).toBeUndefined();
      expect(life?.heard).toEqual([]);

      let checks = 0;
      const lost = memoryText();
      yield* drive(
        live(bound(nearest(() => Effect.succeed("unavailable"))), yield* open(lost), [
          go("one"),
        ]).pipe(
          Effect.provideService(Reasons, service),
          Effect.provideService(
            Guard,
            hostGuard({ handoff: () => Effect.sync(() => ++checks < 3) }) as never,
          ),
        ),
      );
      expect(ended(yield* textOf(lost))).toEqual([]);
    }),
);

// ---- what the general end lets in

const final = { final: true };
class Opaque extends Schema.TaggedError<Opaque>()("Opaque", { cause: Schema.Unknown }, final) {}
class Secret extends Schema.TaggedError<Secret>()(
  "Secret",
  { token: Schema.Redacted(Schema.String) },
  final,
) {}
class Base extends Schema.TaggedError<Base>()("Base", { reason: Schema.String }) {}
class Last extends Base.extend<Last>("Last")({}, final) {}
class Coded extends Schema.TaggedError<Coded>()("Coded", { code: Schema.Int }, final) {}

it.effect(
  "E1 a final error that cannot be saved kills the process at each start. Main reports it and goes on",
  () =>
    Effect.gen(function* () {
      const memory = memoryText();
      const step = () => Effect.fail(new Opaque({ cause: 1n }));
      const first = yield* drive(live(bound(step), yield* open(memory), [go("one")]));
      const second = yield* drive(live(bound(step), yield* open(memory), []));
      expect([first?.exit._tag, first?.heard.length, second?.exit._tag]).toEqual(
        general ? ["Failure", 0, "Failure"] : ["Success", 1, "Success"],
      );
      expect(ended(yield* textOf(memory))).toEqual([]);
    }),
);
it.effect(
  "E2 a final error with a secret field is saved with the secret as plain text. Main saves nothing of it",
  () =>
    Effect.gen(function* () {
      const memory = memoryText();
      const step = () => Effect.fail(new Secret({ token: Redacted.make("hunter2") }));
      yield* drive(live(bound(step), yield* open(memory), [go("one")]));
      expect((yield* textOf(memory)).some((row) => row.includes("hunter2"))).toBe(general);
    }),
);
it.effect(
  "E3 a tool that lists a base class and fails with a final one: a crash turns the end into an open job",
  () =>
    Effect.gen(function* () {
      const tool = Tool.make("look_up", {
        parameters: Schema.Null,
        success: Schema.Null,
        error: Base,
        execute: () => Effect.fail(new Last({ reason: "denied" })),
      });
      const ends = new Set<boolean>();
      for (const after of [false, true])
        for (let k = 1; ; k++) {
          const memory = memoryText();
          const { place, state } = cutAt(yield* open(memory), k, after);
          yield* drive(
            live(
              bound(() => tool(null)),
              place,
              [go("one")],
            ),
          );
          const sent = admitted(yield* textOf(memory));
          yield* drive(
            live(
              bound(() => tool(null)),
              yield* open(memory),
              sent ? [] : ["one"].map(go),
            ),
          );
          ends.add(ended(yield* textOf(memory)).length > 0);
          if (!state.cut) break;
        }
      expect(ends).toEqual(new Set(general ? [true, false] : [false]));
    }),
);
it.effect("E4 a journal that ends on a program's own value cannot be opened by main", () =>
  Effect.gen(function* () {
    if (general) {
      const memory = memoryText();
      yield* drive(
        live(
          bound(() => Effect.fail(new Coded({ code: 5 }))),
          yield* open(memory),
          [go("one")],
        ),
      );
      expect(ended(yield* textOf(memory))[0].refused).toEqual({ code: 5 });
      return write("coded", yield* textOf(memory));
    }
    const memory = yield* refill(readFrom("coded", "general-end") as string[]);
    const life = yield* drive(
      live(
        bound(() => Effect.void),
        yield* open(memory),
        [],
      ),
    );
    expect(life?.exit._tag).toBe("Failure");
  }),
);
