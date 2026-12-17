import { expect, it } from "@effect/vitest";
import { DateTime, Duration, Effect, Result } from "effect";
import { TestClock } from "effect/testing";

import { between, CreateIssue, SEED } from "../GitHub.test-support.ts";
import * as GitHub from "../GitHub.ts";
import { sending } from "./limit.ts";

it.effect.prop(
  "zero retry budget sends once even when the rate limit wake has passed",
  { epoch: between(0, 10_000), lag: between(1, 10_000) },
  ({ epoch, lag }) =>
    Effect.gen(function* () {
      for (const elapsed of [1000, 1000 + lag]) {
        const until = DateTime.makeUnsafe(epoch);
        const limited = new GitHub.RateLimited({
          operation: CreateIssue.route,
          limit: "secondary",
          until,
        });
        yield* TestClock.setTime(epoch + elapsed);

        let sends = 0;
        const send = Effect.suspend(() =>
          ++sends === 1
            ? Effect.fail(limited)
            : Effect.succeed({ status: 201, headers: {}, body: "{}" } satisfies GitHub.Reply),
        );

        const result = yield* Effect.result(sending(send, Duration.zero));
        const span = yield* Effect.currentSpan;
        expect(sends).toBe(1);
        expect(Result.isFailure(result) && result.failure).toBe(limited);
        expect(span.attributes.get("kalfa.github.limit")).toBe("secondary");
        expect(span.attributes.has("kalfa.github.waits")).toBe(false);
      }
    }).pipe(Effect.withSpan("github.limit.test")),
  { arbitrary: { seed: SEED } },
);
