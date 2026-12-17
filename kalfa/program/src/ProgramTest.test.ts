// A1 and A2: one step of a program run alone, through `step` of ProgramTest.test-support.ts. They run in memory on every pull request, with no
// journal and no stream; the client in A2 is a stand-in that answers every request the same way.
import { expect, it } from "@effect/vitest";
import { Cause, Console, Effect, Exit, Layer, Option, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { Program, State } from "./index.ts";
import {
  Count,
  counting,
  defectFor,
  fold,
  makeWorld,
  Refused,
  SEED,
  Text,
  When,
} from "./laws/support.test-support.ts";
import { aloneMove, alones, givens, givenValues } from "./ProgramTest.draws.test-support.ts";
import { step } from "./ProgramTest.test-support.ts";

// A1. Plant: ignore the given values and start from first values, and (i) is red; keep a failed step's writes, and (i) is red; read a given
// date without the JSON codec, and (e) is red.
it.effect.prop(
  "A1 property: one step alone equals a step in a run: from drawn given values, some states given and some not, the step ends as its message says, and each state reads what a plain fold of that one message gives; a typed error or a defect leaves the given values, and a state not given reads its first value",
  { alone: alones },
  ({ alone }) =>
    Effect.gen(function* () {
      const world = yield* makeWorld;
      const message = aloneMove(alone);
      const from = givenValues(alone);
      const after = yield* step(counting(world), message, { states: givens(alone) });
      const want = alone.ending === "ok" ? fold(from, message, 1).after : from;

      expect(
        world.ran[0]?.reads,
        "the step read the given values, and first values where none was given",
      ).toEqual(fold(from, message, 1).reads);
      expect(
        { count: after.read(Count), text: after.read(Text), when: after.read(When).getTime() },
        "each value after the step",
      ).toEqual(want);

      if (alone.ending === "ok") {
        expect(Exit.isSuccess(after.exit), "the step ended well").toBe(true);
      } else if (alone.ending === "fail") {
        expect(
          Exit.isFailure(after.exit) &&
            Option.exists(Cause.findErrorOption(after.exit.cause), (error) =>
              Schema.is(Refused)(error),
            ),
          "the step ended with its typed error",
        ).toBe(true);
      } else {
        expect(
          Exit.isFailure(after.exit) &&
            !Cause.hasFails(after.exit.cause) &&
            Cause.squash(after.exit.cause) === defectFor(message.id),
          "the step ended with its defect",
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

const Lookup = Schema.TaggedStruct("lookup", { user: Schema.String });

const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

const github = Program.make("github").pipe(
  Program.inputs(Lookup, function* (message) {
    const res = yield* HttpClient.get(`https://api.github.com/users/${message.user}`);

    yield* Console.log(yield* res.json);
    yield* Seen.update((n) => n + 1);
  }),
);

/** A client that answers every request with the same small JSON body. */
const answering = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.succeed(HttpClientResponse.fromWeb(request, new Response('{"login":"octocat"}'))),
  ),
);

// A2. Plant: require `Journal` in `step`'s type, and the provide line does not compile (the types file holds that line too).
it.effect(
  "A2 scenario: one step alone needs no journal: the github program's step runs from a given count with only the client stubbed",
  () =>
    // scenario: one fixed program; the point is what the run requires, not a drawn value.
    Effect.gen(function* () {
      const after = yield* step(github, Lookup.make({ user: "octocat" }), {
        states: [[Seen, 3]],
      }).pipe(Effect.provide(answering));

      expect(Exit.isSuccess(after.exit), "the step ended well").toBe(true);
      expect(after.read(Seen), "and counted one more").toBe(4);
    }),
);
