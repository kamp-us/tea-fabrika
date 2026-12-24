// The reviewer's law. A step's service comes from another process, through the real `boundCalls` of the OS, and that process says
// `unavailable` twice before it answers. `run.sh` copies this into `kalfa/os/src`: it needs that package's supports. Main asks three times. In
// both forms the policy sits around the host's own service, which a borrowed call never reaches, so the job ends after one.
import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { inputs, world } from "./Bindings.test-support.ts";

type Reply =
  | { readonly _tag: "failed"; readonly reason: "unavailable" }
  | { readonly _tag: "ok"; readonly n: number };
const reply = (n: number): Reply =>
  n < 3 ? { _tag: "failed", reason: "unavailable" } : { _tag: "ok", n };
class Marked extends Schema.TaggedError<Marked>()(
  "Refused",
  { reason: Schema.String },
  { final: true },
) {}
const made = Program as unknown as {
  readonly ask?: (request: () => Effect.Effect<Reply>) => Effect.Effect<{ readonly n: number }>;
  readonly Refused?: typeof Marked;
};
const Refused = made.Refused ?? Marked;
const step = (one: Effect.Effect<number>) =>
  (made.ask
    ? Effect.map(
        made.ask(() => Effect.map(one, reply)),
        ({ n }) => n,
      )
    : Effect.flatMap(Effect.map(one, reply), (answer) =>
        answer._tag === "ok"
          ? Effect.succeed(answer.n)
          : Effect.fail(new Refused({ reason: answer.reason })),
      )) as Effect.Effect<number>;

for (const way of ["call", "quick"] as const)
  it.effect("B1 " + way + ": how often a borrowed service that is away for a moment is asked", () =>
    Effect.gen(function* () {
      const own: number[] = [];
      const f = yield* world(
        { id: 1, word: 1, order: false },
        { own, asks: { way, around: step } },
      );
      const service = yield* f.start("svc");
      const job = yield* f.launch([{ _tag: "process", role: "changes", to: service }]);
      yield* job.submit({ _tag: inputs.i2, data: { n: 1 } });
      yield* f.called(1);
      for (let i = 0; i < 40; i++) {
        yield* TestClock.adjust("250 millis");
        yield* Effect.promise(() => new Promise((done) => setTimeout(done, 10)));
      }
      expect(own).toEqual([]);
      expect({ calls: f.calls.length, answers: f.answers }).toEqual(
        process.env.FORM === "today" ? { calls: 3, answers: [3] } : { calls: 1, answers: [] },
      );
    }).pipe(Effect.scoped),
  );
