import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { expectTypeOf } from "vitest";

import { LineHost, openPrompt } from "./index.ts";
import { identifier, checks } from "./Line.test-support.ts";

it("L10 type: the program requires its installed line host", () => {
  expectTypeOf<Effect.Services<ReturnType<typeof openPrompt>>>().toEqualTypeOf<
    LineHost | import("effect/Scope").Scope
  >();
});

it.effect.prop(
  "L10 a submission cannot supply identity or authority",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const prompt = yield* openPrompt("prompt");
      for (const extra of [
        { identity: name },
        { sender: name },
        { senders: [name] },
        { authorized: true },
      ]) {
        const input = { source: name, ...extra };
        expect(yield* prompt.submit(input)).toMatchObject({ _tag: "refused" });
      }
    }).pipe(
      Effect.provideService(
        LineHost,
        LineHost.of({
          prepare: () => Effect.die("unexpected selection"),
          admit: () => Effect.die("unexpected authority"),
        }),
      ),
      Effect.scoped,
    ),
  checks,
);
