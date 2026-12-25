// What the agents process says of a trouble, and that nothing of a prompt gets into it (ticket 4422).
import { expect, it } from "@effect/vitest";
import { NoSession, SignedOut } from "@kalfa/agents";
import { AgentsUnavailable, UnknownTurn } from "@kalfa/agents/ledger";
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
const untested =
  "The agent did not start: the test that keeps agents apart did not pass. It tries again by itself.";
/** What a person hears of each reason. */
const SAID: Readonly<Record<Refused["reason"], string | undefined>> = {
  missing: "The container tool did not start. Check that it is installed.",
  // The container package says what is wrong with its service, whether it was started, and what to type.
  service: undefined,
  image:
    "The image in agents.image is not in the container service. If you built it before, the service may run over another data folder: check that first, as the README says. Else build it.",
  foreign:
    "The agent did not start: something else on this computer has its container's name. It tries again by itself.",
  lost: "The agent did not start: its files are gone from this computer. No empty ones were made. Stop the job to end it.",
  mounted: untested,
  rights: untested,
  unproven: untested,
  rules: untested,
  reachable: untested,
  failed:
    "The container tool failed or took too long, or its answer was not understood. It is asked again by itself.",
};
const away = new AgentsUnavailable({
  reason: new Unreachable({ cause: Redacted.make(SECRET) }),
});

// Plants: print the cause; print a refusal's own detail; say it of an end that is not known yet; look at the first reason alone.
it.effect("a trouble is said in words of our own, and no text of its cause", () =>
  Effect.gen(function* () {
    const causes: Array<Cause.Cause<unknown>> = [
      Cause.fail(SECRET),
      Cause.fail(new NoSession()),
      Cause.die(new Error(SECRET)),
      Cause.fail({ _tag: SECRET, message: SECRET }),
      ...reasons
        .filter((reason) => SAID[reason])
        .flatMap((reason) => [Cause.fail(refused(reason)), Cause.die(refused(reason))]),
      Cause.die(new Refused({ reason: "failed", detail: SECRET, rebuild: true })),
    ];
    for (const cause of causes) {
      const { said, says } = heard();
      yield* says.failure(cause);
      expect(said, String(cause)).toHaveLength(1);
      expect(said[0]).not.toContain(SECRET);
      expect(said[0]).toMatch(/^[A-Z].*\.$/u);
    }
    // The socket to the project says when that one is news, an end that is not known yet is asked for again, and a stop is no trouble.
    const quiet = [new UnknownTurn(), away].flatMap((error) => [
      Cause.fail(error),
      Cause.die(error),
    ]);
    for (const cause of [...quiet, Cause.interrupt()]) {
      const { said, says } = heard();
      yield* says.failure(cause);
      expect(said, String(cause)).toEqual([]);
      // It hides nothing that comes with it.
      yield* says.failure(Cause.combine(cause, Cause.die(new Error(SECRET))));
      expect(said, String(cause)).toHaveLength(1);
    }
  }),
);

// Plants: swap two; never say that the image is to be built again; add a line of our own for the service.
it.effect(
  "each reason has its own sentence, and the container package alone speaks of its service",
  () =>
    Effect.gen(function* () {
      const told = Effect.fnUntraced(function* (refusal: Refused) {
        const failed = heard();
        yield* failed.says.failure(Cause.fail(refusal));
        const looked = heard();
        yield* looked.says.trouble(refusal);
        expect(looked.said).toEqual(failed.said);
        return failed.said;
      });
      for (const reason of reasons) {
        expect(yield* told(refused(reason)), reason).toEqual(SAID[reason] ? [SAID[reason]] : []);
        expect(yield* told(new Refused({ reason, detail: SECRET, rebuild: true })), reason).toEqual(
          [
            "The image in agents.image was built without a part that keeps agents apart. Build it again as the README says.",
          ],
        );
      }
    }),
);

/** What the person who runs the agents process reads of a question that a signed-out agent did not take. */
const SIGNED_OUT = "An agent is not signed in to Claude, and it did not answer.";
const FAILED =
  "Something failed in the agents process. A prompt that waits is tried again by itself. If this line comes back, start the agents process again.";

// Plants: say it of every signed-out answer; say it each time; let one signed-out answer explain a failure beside it.
it.effect(
  "a harness signed out before a prompt has a line of its own, and one in a turn has not",
  () =>
    Effect.gen(function* () {
      const signedOut = heard();
      const before = new SignedOut({ beforeTurn: true });
      yield* signedOut.says.failure(Cause.fail(before));
      yield* TestClock.adjust("1 minute");
      yield* signedOut.says.failure(Cause.die(before));
      expect(signedOut.said).toEqual([SIGNED_OUT]);
      yield* TestClock.adjust("3 minutes");
      yield* signedOut.says.failure(Cause.fail(before));
      expect(signedOut.said).toEqual([SIGNED_OUT, SIGNED_OUT]);
      // The login ended while the turn ran. That line is the one of any failure.
      const inTurn = heard();
      yield* inTurn.says.failure(Cause.fail(new SignedOut()));
      expect(inTurn.said).toEqual([FAILED]);
      // Another failure beside it is not explained by it.
      const more = heard();
      yield* more.says.failure(Cause.combine(Cause.fail(before), Cause.die(new Error(SECRET))));
      expect(more.said).toEqual([FAILED]);
    }),
);

const Step = Schema.Struct({
  reason: Schema.Literals(reasons.filter((reason) => reason !== "service")),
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
