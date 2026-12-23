// What the agents process says of a trouble, and that nothing of a prompt gets into it (ticket 4422).
import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
import { AgentsUnavailable } from "@kalfa/agents/ledger";
import { Refused } from "@kalfa/container";
import { Unreachable } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Cause, Effect, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";

import { saying } from "./AgentsLines.ts";

const SECRET = "the prompt of a person";
const heard = () => {
  const said: string[] = [];
  const says = saying((state, { say }) =>
    Effect.sync(() => {
      expect(state).toBe("waiting");
      said.push(say);
    }),
  );
  return { said, says };
};
const refused = (reason: Refused["reason"]) => new Refused({ reason, detail: SECRET });
const reasons = Refused.fields.reason.literals;
const away = new AgentsUnavailable({
  reason: new Unreachable({ cause: Redacted.make(SECRET) }),
});

// Plants: print the cause; print a refusal's own detail.
it.effect("a trouble is said in words of our own, and no text of its cause", () =>
  Effect.gen(function* () {
    const causes: Array<Cause.Cause<unknown>> = [
      Cause.fail(SECRET),
      Cause.fail(new NoSession()),
      Cause.die(new Error(SECRET)),
      Cause.fail({ _tag: SECRET, message: SECRET }),
      ...reasons.flatMap((reason) => [Cause.fail(refused(reason)), Cause.die(refused(reason))]),
      Cause.die(new Refused({ reason: "failed", detail: SECRET, rebuild: true })),
    ];
    for (const cause of causes) {
      const { said, says } = heard();
      yield* says.failure(cause);
      expect(said, String(cause)).toHaveLength(1);
      expect(said[0]).not.toContain(SECRET);
      expect(said[0]).toMatch(/^[A-Z].*\.$/u);
    }
    // These have a line of their own, or are no trouble.
    for (const cause of [Cause.fail(away), Cause.die(away), Cause.interrupt()]) {
      const { said, says } = heard();
      yield* says.failure(cause);
      expect(said).toEqual([]);
    }
  }),
);

const Step = Schema.Struct({
  reason: Schema.Literals(reasons),
  /** Seconds since the one before. */
  later: Schema.Literals([0, 5, 60, 119, 121, 600]),
});
// Plants: say it each time; say it once for good; count the two minutes from when it was said; forget one trouble at the next.
it.effect.prop(
  "a trouble that goes on is said once, also between others, and again after two minutes without it",
  { steps: Arbitrary.array(Arbitrary.schema(Step), { minLength: 1, maxLength: 20 }) },
  ({ steps }) =>
    Effect.gen(function* () {
      /** The one line of each reason, by a process that heard nothing before. */
      const words = new Map<string, string>();
      for (const { reason } of steps) {
        const { said, says } = heard();
        yield* says.failure(Cause.fail(refused(reason)));
        words.set(reason, said[0]!);
      }
      const { said, says } = heard();
      const last = new Map<string, number>();
      const expected: string[] = [];
      let now = 0;
      for (const { reason, later } of steps) {
        now += later;
        yield* TestClock.adjust(later * 1000);
        const word = words.get(reason)!;
        const before = last.get(word);
        if (before === undefined || now - before >= 120) expected.push(word);
        last.set(word, now);
        yield* says.failure(Cause.die(refused(reason)));
      }
      expect(said).toEqual(expected);
    }),
  { arbitrary: { runs: runsFor({ fast: 60, full: 600 }) } },
);
