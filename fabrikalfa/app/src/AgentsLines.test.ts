// What the agents process says of a trouble, and that nothing of a prompt gets into it (ticket 4422).
import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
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

const STILL =
  "Nobody saw the older program of that agent stop, so it may still run. A question that waits tries the stop again by itself about once a minute, and the stop works only while the container service runs.";
const UNSTOPPED =
  "Claude does not start, since the image in agents.image is not the one that this kalfa was reviewed with. " +
  STILL;
/** As the start check of a chat fails. Its class is that package's own, so only its shape gets here. */
const notForChat = (part: "image" | "files") => ({ _tag: "NotForChat", part, seen: SECRET });
// Plants: say that something failed; say which part it was.
it.effect("a chat in another image is said in one line of its own, whatever the check saw", () =>
  Effect.gen(function* () {
    const { said, says } = heard();
    for (const part of ["image", "files"] as const) {
      yield* says.failure(Cause.fail(notForChat(part)));
      yield* says.failure(Cause.die(notForChat(part)));
    }
    expect(said).toEqual([
      "The image in agents.image is not the one that this kalfa was reviewed with, so Claude does not start in it. Another build of the same files is another image. Agents with other harnesses are not affected.",
    ]);
  }),
);

// Plant: say the same as when the older program was seen to stop.
it.effect("a chat in another image says so when nobody saw its older program stop", () =>
  Effect.gen(function* () {
    const { said, says } = heard();
    yield* says.failure(Cause.fail({ _tag: "NotStopped", seen: SECRET }));
    yield* says.failure(Cause.fail(notForChat("image")));
    expect(said).toHaveLength(2);
    expect(said[0]).toBe(UNSTOPPED);
  }),
);

// Plants: look for it among the failures alone; say the reason of the pin for a home whose image is not there; leave out one of the two.
it.effect(
  "an unseen stop is said once however it arrives, beside what the home was refused for",
  () =>
    Effect.gen(function* () {
      for (const [first, expected] of [
        [notForChat("image"), [UNSTOPPED]],
        [refused("image"), [SAID.image, STILL]],
        [refused("lost"), [SAID.lost, STILL]],
      ] as const) {
        const { said, says } = heard();
        const unseen = { _tag: "NotStopped", seen: SECRET, first };
        for (let turn = 0; turn < 2; turn++) {
          yield* says.failure(Cause.die(unseen));
          yield* says.failure(Cause.fail(unseen));
        }
        expect(said).toEqual(expected);
      }
    }),
);

// Plants: say of a container that is not listed what is said of one that would not stop; leave out what ends the wait.
it.effect(
  "an unseen stop of a container that is not listed says that, where it may be and what ends the wait",
  () =>
    Effect.gen(function* () {
      for (const [first, lines] of [
        [notForChat("image"), 1],
        [refused("image"), 2],
        [refused("lost"), 2],
      ] as const) {
        const { said, says } = heard();
        yield* says.failure(
          Cause.fail({ _tag: "NotStopped", seen: SECRET, first, unlisted: true }),
        );
        expect(said).toHaveLength(lines);
        const last = said.at(-1)!;
        expect(last).toContain("No container of that agent is listed");
        expect(last).toContain("another data folder");
        expect(last).toContain("The wait ends");
        expect(last).not.toMatch(/container service runs|service does not run/u);
        expect(last).not.toContain(SECRET);
      }
    }),
);

// Plants: say of a chat's home whose row changed that the image is another one; say nothing of the stop.
it.effect(
  "a session that held a chat and whose row is not Claude's now says so, and what to put back",
  () =>
    Effect.gen(function* () {
      const no = { _tag: "NotForChat", part: "home" };
      for (const [error, stop] of [
        [no, false],
        [{ _tag: "NotStopped", seen: SECRET, first: no }, true],
      ] as const) {
        const { said, says } = heard();
        yield* says.failure(Cause.fail(error));
        yield* says.failure(Cause.die(error));
        expect(said).toHaveLength(1);
        expect(said[0]).toContain("held a chat with Claude");
        expect(said[0]).toContain("Put Claude's command back");
        expect(said[0]).not.toContain("image");
        expect(said[0]).not.toContain(SECRET);
        expect(said[0]!.includes("may still run")).toBe(stop);
      }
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
