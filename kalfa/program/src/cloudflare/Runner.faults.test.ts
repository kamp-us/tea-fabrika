// R7 to R12, R16 and R19 to R26: what the runner does when the Ledger fails, conflicts or is taken over, when a step dies, when a start races, when a
// program has args, and what a step's `Process` gives on the runner (ticket 2146). Every law runs the runner's core in Node over the world of
// `Runner.test-support.ts`, with Effect's TestClock: no workerd.
import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import {
  Arbitrary,
  Cause,
  Clock,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Predicate,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import { openLedgerJournal } from "../internal/ledger.ts";
import { ProgramUnavailable } from "../JournalLedger.ts";
import {
  Add,
  Boom,
  Call,
  CALLS,
  between,
  check,
  counterCall,
  finishing,
  type FailureTag,
  keeperCall,
  nameOf,
  pick,
  refuser,
  runsOf,
  startTrouble,
  SendTo,
  Where,
  world,
  type World,
} from "./Runner.test-support.ts";

const PLACE = "place-a";

const OTHER = "place-b";

const SETTINGS = { recheck: "2 seconds", retry: "1 second" } as const;

const RECHECK = 2_000;

const RETRY = 1_000;

/** Appends `n` adds of 1..n to `name` and hands each wake on as it comes. */
const feed = (w: World, name: string, ids: ReadonlyArray<string>) =>
  Effect.forEach(ids, (id, index) =>
    Effect.gen(function* () {
      yield* Effect.orDie(w.append(name, Add.make({ n: index + 1 }), id));
      yield* w.deliver();
    }),
  );

/** The sum of 1..n. */
const sumTo = (n: number) => (n * (n + 1)) / 2;

/** Rings the alarm until nothing is left to do: the clock moved past every retry and recheck. */
const drain = (w: World, place: string) =>
  Effect.gen(function* () {
    yield* TestClock.adjust(2 * RECHECK);
    yield* w.ring(place, 6);
  });

// R7. Plants: treat every `ProgramUnavailable` as a defect in `faultOf` (one `Unreachable` ends the process); treat `BadRow` like `Unreachable`
// in `faultOf` (BadRow is retried, and no exited fact is written).
it.effect.prop(
  "R7 property: a Ledger failure at any call of a wake: the wake ends without failing, the alarm is at most `retry` ahead, the failure reached the ErrorReporter, the other process is served, and a later wake ends with the fold; BadRow ends the process as a defect with one exited fact",
  {
    at: between(0, 14),
    failure: pick<FailureTag>(["Unreachable", "StorageFailed", "BadRow"]),
    messages: between(1, 3),
  },
  ({ at, failure, messages }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });
      const ids = Array.from({ length: messages }, (_, index) => `m-${index}`);

      yield* w.start(PLACE, counterCall("c:0"));
      yield* w.start(PLACE, counterCall("c:1"));
      yield* w.arm(PLACE, { _tag: "Fails", at, failure });

      const before = yield* Clock.currentTimeMillis;
      const exits = yield* Effect.forEach(ids, (id, index) =>
        Effect.gen(function* () {
          // Refused once BadRow ended the process: the name is gone.
          yield* Effect.ignore(w.append("c:0", Add.make({ n: index + 1 }), id));

          return yield* Effect.exit(w.deliver());
        }),
      );

      expect(exits.every(Exit.isSuccess), "every wake ended without failing").toBe(true);

      const fired = (yield* w.at(PLACE)).trouble === undefined;

      // The other process: served by the same runner after the failure.
      yield* Effect.orDie(w.append("c:1", Add.make({ n: 7 }), "other"));
      yield* w.deliver();
      expect(runsOf(w.lab, "other"), "the other process is served").toBe(1);

      if (fired && failure !== "BadRow") {
        expect(w.heard.length, "the failure reached the ErrorReporter").toBeGreaterThan(0);
        expect(String(w.heard.map((cause) => Cause.squash(cause))), "named by its tag").toContain(
          failure,
        );
        expect(
          (yield* w.at(PLACE)).alarms.some((point) => point !== null && point <= before + RETRY),
          "an alarm at most `retry` ahead",
        ).toBe(true);
      }

      yield* drain(w, PLACE);

      const facts = yield* w.facts("c:0");
      const exited = facts.filter((fact) => fact._tag === "exited");

      if (fired && failure === "BadRow") {
        expect(exited.length, "BadRow: one exited fact").toBe(1);
        expect(exited[0]?._tag === "exited" ? exited[0].reason._tag : "", "as a defect").toBe(
          "defect",
        );
        expect(
          (yield* w.rows(PLACE)).map((row) => row.process),
          "and the row is gone",
        ).not.toContain("c:0");

        return;
      }

      expect(exited, "no process ended").toEqual([]);
      expect((yield* w.model(PLACE, "c:0")).states["total"], "the fold").toBe(sumTo(messages));
    }).pipe(Effect.scoped),
  check(40),
);

// R8. Plant: append again with no read after a conflict in the guard (the save is kept twice, or the bound never comes).
it.effect.prop(
  "R8 property: conflicts from the Ledger are read again and decided again: under the bound every body ran once and the states equal the fold; at the bound the save is kept nowhere, it is reported, and a later wake goes on to the fold",
  { at: between(0, 6), times: between(1, 7), messages: between(1, 3) },
  ({ at, times, messages }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });
      const ids = Array.from({ length: messages }, (_, index) => `m-${index}`);

      yield* w.start(PLACE, counterCall("c:0"));
      yield* w.arm(PLACE, { _tag: "Conflicts", at, times });
      yield* feed(w, "c:0", ids);

      const bound = w.settings.conflicts;
      const reached = (yield* w.at(PLACE)).appends > at && times >= bound;

      if (reached) {
        expect(
          String(w.heard.map((cause) => Cause.squash(cause))),
          "at the bound it is reported",
        ).toContain("RevisionConflict");
      } else {
        expect(w.heard, "under the bound nothing is reported").toEqual([]);

        for (const id of ids) {
          expect(runsOf(w.lab, id), `${id} ran once`).toBe(1);
        }
      }

      yield* drain(w, PLACE);
      expect((yield* w.model(PLACE, "c:0")).states["total"], "the fold").toBe(sumTo(messages));
    }).pipe(Effect.scoped),
  check(40),
);

// R9. Plant: write `exited` on `TakenOver` in `ended`; keep the row; write no fact on `TakenOver` (the name stays live, so a later send is kept).
it.effect.prop(
  "R9 property: a newer open of the journal between wakes: the runner's next save is refused, the row is deleted, one taken_over fact with the pid is written and no exited fact, so the name is no longer live and a later send is refused, no step body runs here after the newer open, and later wakes leave that journal alone",
  { before: between(0, 3), after: between(1, 3), reset: pick([false, true]) },
  ({ before, after, reset }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      yield* w.start(PLACE, counterCall("c:0"));
      yield* feed(
        w,
        "c:0",
        Array.from({ length: before }, (_, index) => `old-${index}`),
      );

      const [row] = yield* w.rows(PLACE);

      if (row === undefined) {
        return yield* Effect.die(new Error("the process has no row"));
      }

      yield* openLedgerJournal(
        w.raw,
        row.journal,
        "newer",
        5,
        (reason) => new ProgramUnavailable({ reason }),
      );

      if (reset) {
        yield* w.reset(PLACE);
      }

      const runs = w.lab.runs.length;
      const ids = Array.from({ length: after }, (_, index) => `new-${index}`);

      for (const id of ids) {
        yield* Effect.orDie(Effect.ignore(w.append("c:0", Add.make({ n: 1 }), id)));
        yield* w.deliver();
      }

      const journal = (yield* w.entries(`journal/${row.journal}`)).length;

      yield* drain(w, PLACE);

      expect(w.lab.runs.length, "no body ran after the newer open").toBe(runs);
      expect(yield* w.rows(PLACE), "the row is gone").toEqual([]);
      expect(
        (yield* w.facts("c:0")).filter((fact) => fact._tag === "exited"),
        "no exited fact",
      ).toEqual([]);
      expect(
        (yield* w.facts("c:0")).filter((fact) => fact._tag === "taken_over"),
        "one taken_over fact with the pid",
      ).toEqual([{ _tag: "taken_over", pid: row.pid }]);
      expect(
        Exit.isFailure(yield* Effect.exit(w.append("c:0", Add.make({ n: 1 }), "late"))),
        "a later send is refused",
      ).toBe(true);
      expect((yield* w.entries(`journal/${row.journal}`)).length, "the journal is left alone").toBe(
        journal,
      );
      expect(
        (yield* w.entries(`journal/${row.journal}`)).at(-1)?.type,
        "the newer open is its last entry",
      ).toBe("opened");
    }).pipe(Effect.scoped),
  check(20),
);

// R10. Plant: keep the row on a defect in `ended` (the process is served again and dies again: two exited facts).
it.effect.prop(
  "R10 property: a defect at step k: one exited fact with the pid and the defect's class, the row deleted, a later send to the name refused under LiveNameAdmission, the other process untouched",
  { k: between(0, 3), others: between(0, 3) },
  ({ k, others }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      const started = yield* w.start(PLACE, counterCall("c:0"));
      yield* w.start(PLACE, counterCall("c:1"));
      yield* feed(
        w,
        "c:0",
        Array.from({ length: k }, (_, index) => `ok-${index}`),
      );
      yield* Effect.orDie(w.append("c:0", Boom.make({}), "boom"));
      yield* w.deliver();
      yield* feed(
        w,
        "c:1",
        Array.from({ length: others }, (_, index) => `other-${index}`),
      );
      yield* drain(w, PLACE);

      const exited = (yield* w.facts("c:0")).filter((fact) => fact._tag === "exited");

      expect(exited, "one exited fact with the pid and the class").toEqual([
        {
          _tag: "exited",
          pid: started._tag === "started" ? started.pid : "",
          reason: { _tag: "defect", class: "RangeError" },
        },
      ]);
      expect(
        (yield* w.rows(PLACE)).map((row) => row.process),
        "its row is gone, the other's stays",
      ).toEqual(["c:1"]);

      const refused = yield* Effect.exit(w.append("c:0", Add.make({ n: 1 }), "late"));

      expect(Exit.isFailure(refused), "a later send is refused").toBe(true);
      expect(
        (yield* w.model(PLACE, "c:1")).states["total"] ?? 0,
        "the other process is untouched",
      ).toBe(sumTo(others));
    }).pipe(Effect.scoped),
  check(20),
);

// R11. Plant: append `started` with no expected revision in `startOnce` (two facts); answer before the init (a failed init answers `started`).
it.effect.prop(
  "R11 property: a start answers started once its init ended well, with one started fact naming this place and the journal key; a live name here or elsewhere answers already_started with its pid; two places starting one name keep one started fact, and the loser answers the winner's pid and keeps no row; a failed init answers not_started with its class, with no fact and no row",
  { again: pick([PLACE, OTHER]), race: pick([false, true]) },
  ({ again, race }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      if (race) {
        const hold = yield* w.holdStart(PLACE);
        const first = yield* Effect.forkChild(w.start(PLACE, counterCall("c:0")));

        yield* Deferred.await(hold.held);

        const winner = yield* w.start(OTHER, counterCall("c:0"));

        yield* Deferred.succeed(hold.release, undefined);

        const loser = yield* Fiber.join(first);

        expect(winner._tag, "the second place won").toBe("started");
        expect(loser, "the loser answers the winner's pid").toEqual({
          _tag: "already_started",
          pid: winner._tag === "started" ? winner.pid : "",
        });
        expect(yield* w.rows(PLACE), "and keeps no row").toEqual([]);
        expect(
          (yield* w.facts("c:0")).filter((fact) => fact._tag === "started").length,
          "one started fact",
        ).toBe(1);

        return;
      }

      const answer = yield* w.start(PLACE, counterCall("c:0"));
      const [row] = yield* w.rows(PLACE);
      const facts = yield* w.facts("c:0");

      expect(answer._tag, "started").toBe("started");
      expect(facts, "one started fact naming the place and the journal").toEqual([
        {
          _tag: "started",
          pid: answer._tag === "started" ? answer.pid : "",
          process: "c:0",
          program: "counter",
          place: PLACE,
          journal: row?.journal,
        },
      ]);

      const twice = yield* w.start(again, counterCall("c:0"));

      expect(twice, "a live name answers already_started").toEqual({
        _tag: "already_started",
        pid: answer._tag === "started" ? answer.pid : "",
      });

      const failed = yield* w.start(PLACE, {
        process: counterCall("r:0").process,
        program: "refuser",
      });

      expect(failed, "a failed init").toEqual({
        _tag: "not_started",
        reason: { _tag: "error", class: "Refused" },
      });
      expect(yield* w.facts("r:0"), "no fact").toEqual([]);
      expect(
        (yield* w.rows(PLACE)).map((one) => one.process),
        "no row",
      ).toEqual(["c:0"]);
      expect(refuser, "the refuser is hosted").toBeDefined();
    }).pipe(Effect.scoped),
  check(10),
);

// R12. Plant: hand the step the encoded args (`since` reads as text).
it.effect.prop(
  "R12 property: a program with args reads the decoded args in its init and every step, in every wake, after any resets",
  {
    label: Arbitrary.schema(Schema.String),
    since: between(0, 4_000_000_000_000),
    resets: Arbitrary.array(pick([false, true]), { minLength: 1, maxLength: 4 }),
  },
  ({ label, since, resets }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      yield* w.start(PLACE, keeperCall("k:0", { label, since: DateTime.makeUnsafe(since) }));

      for (const [index, reset] of resets.entries()) {
        if (reset) {
          yield* w.reset(PLACE);
        }

        yield* Effect.orDie(w.append("k:0", Add.make({ n: 1 }), `k-${index}`));
        yield* w.deliver();
      }

      expect(
        w.lab.args.map((one) => one.body),
        "the init and every step",
      ).toEqual(["init", ...resets.map((_, index) => `k-${index}`)]);

      for (const one of w.lab.args) {
        expect(one, `${one.body} read the decoded args`).toEqual({ body: one.body, label, since });
      }
    }).pipe(Effect.scoped),
  check(30),
);

// R16. Plant: answer `send` from the memory registry on the runner (the inbox stays empty); answer `whereis` with none.
it.effect.prop(
  "R16 property: on the runner, Process.send to a live name appends one entry to its inbox, and a step sent again after a Ledger failure appends nothing more; whereis answers from the facts; each other Process call dies naming itself",
  { at: between(0, 14), n: between(1, 9), which: pick(CALLS) },
  ({ at, n, which }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      yield* w.start(PLACE, counterCall("c:0"));

      const target = yield* w.start(OTHER, counterCall("c:1"));

      yield* w.arm(PLACE, { _tag: "Fails", at, failure: "Unreachable" });
      yield* Effect.orDie(w.append("c:0", SendTo.make({ to: "c:1", n }), "send"));
      yield* w.deliver();
      yield* drain(w, PLACE);
      yield* drain(w, OTHER);

      const inbox = yield* w.entries("inbox/c:1");

      expect(inbox.length, "one entry on its inbox").toBe(1);
      expect((yield* w.model(OTHER, "c:1")).states["total"], "handled there").toBe(n);

      yield* Effect.orDie(w.append("c:0", Where.make({ name: "c:1" }), "where"));
      yield* Effect.orDie(w.append("c:0", Where.make({ name: "nobody" }), "nowhere"));
      yield* Effect.orDie(w.append("c:0", Call.make({ which }), "call"));
      yield* w.deliver();
      yield* drain(w, PLACE);

      const answers = new Map(w.lab.answers.map((one) => [one.id, one.answer]));

      expect(answers.get("where"), "whereis from the facts").toBe(
        `${target._tag === "started" ? target.pid : ""}@${OTHER}`,
      );
      expect(answers.get("nowhere"), "a name with no facts").toBe("none");
      expect(answers.get("call"), "the other call dies naming itself").toContain(
        `Process.${which} does not run on the Cloudflare runner yet`,
      );
    }).pipe(Effect.scoped),
  check(30),
);

// R19. Plant: take the lock in `woken` before handing the call to the reader (the wake waits for itself; the law times out).
it.effect(
  "R19 scenario: woken hands its call to the reader before it waits on the lock: a step whose send waits on a down name inside a wake hears the facts' wake",
  () =>
    Effect.gen(function* () {
      const w = yield* world({ settings: { ...SETTINGS, retry: "1 hour", answer: "1 hour" } });
      const facts = "processes/d:0";

      yield* Effect.orDie(
        w.raw.append(facts, EntryId.make("started:d0"), {
          type: "started",
          body: {
            _tag: "started",
            pid: "d0",
            process: "d:0",
            program: "counter",
            place: OTHER,
            journal: "d:0#d0",
          },
        }),
      );
      yield* Effect.orDie(
        w.raw.append(facts, EntryId.make("exited:d0"), {
          type: "exited",
          body: {
            _tag: "exited",
            pid: "d0",
            reason: { _tag: "defect", class: "RangeError" },
            down: true,
          },
        }),
      );
      yield* w.start(PLACE, counterCall("c:0"));
      yield* Effect.orDie(w.append("c:0", SendTo.make({ to: "d:0", n: 3 }), "send"));

      const wake = yield* Effect.forkChild(w.deliver());

      for (let tick = 0; tick < 2_000 && !w.parkedOn(facts); tick += 1) {
        yield* Effect.yieldNow;
      }

      expect(w.parkedOn(facts), "the send waits on the down name's facts").toBe(true);

      yield* Effect.orDie(
        w.raw.append(facts, EntryId.make("owed:d0"), {
          type: "owed",
          body: { _tag: "owed", pid: "d0" },
        }),
      );

      // The bound is on the real clock: the law's clock stands still, so a wake that waits for itself would wait for ever.
      const heard = yield* w
        .deliver()
        .pipe(
          Effect.andThen(Fiber.join(wake)),
          Effect.as("heard"),
          Effect.raceFirst(TestClock.withLive(Effect.as(Effect.sleep("2 seconds"), "timed out"))),
        );

      expect(heard, "the wake ended: the send heard the facts").toBe("heard");
      expect((yield* w.entries("inbox/d:0")).length, "and appended to the owed name's inbox").toBe(
        1,
      );
    }).pipe(Effect.scoped),
);

// R20. Plants: drop the start's check that a program with no args was given none (the start answers started); drop the start's decode of the
// args (the start answers not_started).
it.effect.prop(
  "R20 property: a start whose args do not fit its program, args for a program that takes none, none for a program that takes some, or args its schema refuses, dies at the door, and leaves no row and no fact",
  {
    kind: pick(["extra", "missing", "misfit"] as const),
    json: Arbitrary.schema(Schema.Json),
    n: between(-1_000, 1_000),
  },
  ({ kind, json, n }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });
      const call =
        kind === "extra"
          ? { ...counterCall("c:0"), args: json }
          : kind === "missing"
            ? { process: counterCall("c:0").process, program: "keeper" }
            : {
                process: counterCall("c:0").process,
                program: "keeper",
                args: { label: n, since: n },
              };
      const exit = yield* Effect.exit(w.start(PLACE, call));

      expect(
        Exit.isFailure(exit) && exit.cause.reasons.some(Cause.isDieReason),
        "the start died",
      ).toBe(true);
      expect(yield* w.rows(PLACE), "no row").toEqual([]);
      expect(yield* w.facts("c:0"), "no fact").toEqual([]);
    }).pipe(Effect.scoped),
  check(30),
);

// R21. Plant: skip the branch of `startOnce` that finds its own `started` fact already kept: the next wake reads that fact as another pid's,
// drops the row, and the name reads live with no host.
it.effect.prop(
  "R21 property: a start the Ledger fails at any call ends, once the alarm has rung, either hosted here as live under the one started fact's pid, or with no row and the name not live; never a live name with no row here",
  {
    at: between(0, 12),
    failure: pick<FailureTag>(["Unreachable", "StorageFailed", "BadRow"]),
  },
  ({ at, failure }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      yield* w.arm(PLACE, { _tag: "Fails", at, failure });

      const answer = yield* Effect.exit(w.start(PLACE, counterCall("c:0")));

      yield* drain(w, PLACE);

      const rows = yield* w.rows(PLACE);
      const facts = yield* w.facts("c:0");
      const started = facts.flatMap((fact) => (fact._tag === "started" ? [fact] : []));
      const ended = facts.filter((fact) => fact._tag !== "started");

      expect(started.length, "at most one started fact").toBeLessThanOrEqual(1);

      if (rows.length === 0) {
        expect(ended.length, "no row: every started fact is ended, so the name is not live").toBe(
          started.length,
        );
      } else {
        expect(
          rows.map((row) => [row._tag, row.pid]),
          "hosted here, live, under the started fact's pid",
        ).toEqual([["live", started[0]?.pid]]);
        expect(ended, "and not ended").toEqual([]);
      }

      if (failure !== "BadRow" && Exit.isSuccess(answer) && answer.value._tag === "started") {
        expect(
          rows.map((row) => row.pid),
          "a start that answered started stays hosted",
        ).toEqual([answer.value.pid]);
      }
    }).pipe(Effect.scoped),
  check(60),
);

// R22. Plant: drop the report of a failed init that a wake's row pass found (`Effect.void` for `ErrorReporter.report`). A start the Ledger
// failed after its row was put keeps that `starting` row, and the rows of that wake or a later one finish it, with no caller to answer.
it.effect.prop(
  "R22 property: a start the Ledger fails at any call, of a program whose init fails: every run of the init either answered the start's caller not_started or reached the ErrorReporter, and no row and no fact are left",
  {
    at: between(0, 8),
    failure: pick<FailureTag>(["Unreachable", "StorageFailed"]),
  },
  ({ at, failure }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      yield* w.arm(PLACE, { _tag: "Fails", at, failure });

      const before = w.heard.length;
      const answer = yield* Effect.exit(
        w.start(PLACE, { process: counterCall("r:0").process, program: "refuser" }),
      );

      yield* drain(w, PLACE);

      const answered = Exit.isSuccess(answer) && answer.value._tag === "not_started" ? 1 : 0;
      const reported = w.heard
        .slice(before)
        .filter((cause) => Predicate.isTagged(Cause.squash(cause), "Refused")).length;

      expect(
        Exit.isSuccess(answer) ? answer.value._tag : "failed",
        "the start answers not_started or fails",
      ).not.toBe("started");
      expect(answered + reported, "each run of the init answered or reported").toBe(
        w.lab.refused.length,
      );
      expect(yield* w.rows(PLACE), "no row").toEqual([]);
      expect(yield* w.facts("r:0"), "no fact").toEqual([]);
    }).pipe(Effect.scoped),
  check(30),
);

const startInputs = {
  index: between(0, 1_000),
  n: between(1, 100),
  alarmFirst: pick([true, false]),
};
const defect = { _tag: "defect", class: "ProgramUnavailable" };
const failedStart = { _tag: "not_started", reason: defect };

const reported = (w: World, failure: unknown) =>
  w.heard.some((cause) =>
    cause.reasons.some(
      (one) =>
        Cause.isFailReason(one) &&
        Schema.is(ProgramUnavailable)(one.error) &&
        one.error.cause === failure,
    ),
  );

/** An outage leaves a starting row, either before the claim or after saving it. */
const pendingStart = (w: World, name: string, saved: boolean) =>
  Effect.gen(function* () {
    yield* w.arm(
      PLACE,
      startTrouble(name, saved ? { floor: "StorageFailed" } : { claim: "Unreachable" }),
    );
    yield* Effect.flip(w.start(PLACE, counterCall(name)));
    expect(yield* w.rows(PLACE)).toMatchObject([{ _tag: "starting" }]);
    yield* w.reset(PLACE);
  });

const failStart = (w: World, fault: ReturnType<typeof startTrouble>, later: boolean) =>
  Effect.gen(function* () {
    yield* w.arm(PLACE, fault);
    if (later) {
      // Run just the retry alarm. A queued sibling wake would make another cleanup attempt.
      yield* TestClock.adjust(RETRY);
      yield* w.alarm(PLACE);
      expect(reported(w, fault.failures[0])).toBe(true);
    } else {
      expect(yield* w.start(PLACE, counterCall(fault.process))).toEqual(failedStart);
    }
  });

const wakeAgain = (w: World, name: string, alarmFirst: boolean) =>
  Effect.gen(function* () {
    yield* w.reset(PLACE);
    const alarm = (yield* w.at(PLACE)).runner.alarm;
    const wake = w.woken(PLACE, `inbox/${name}`);
    yield* Effect.all(alarmFirst ? [alarm, wake] : [wake, alarm]);
  });

/** Check the bytes on the Ledger, so a decoder cannot hide an extra field in the defect. */
const expectClosed = (w: World, name: string, before = 0) =>
  Effect.gen(function* () {
    const facts = (yield* w.facts(name)).slice(before);
    expect(facts).toMatchObject([{ _tag: "started" }, { _tag: "exited" }]);
    expect((yield* w.entries(`processes/${name}`)).at(-1)?.body).toEqual({
      _tag: "exited",
      pid: facts[0]?.pid,
      reason: defect,
    });
  });

it.effect.prop(
  "R23 property: a bad claim ends only this pid and only if its start was saved",
  { index: startInputs.index, alarmFirst: startInputs.alarmFirst },
  ({ index, alarmFirst }) =>
    Effect.gen(function* () {
      const name = `c:${index}`;
      for (const phase of ["claim", "started", "reply", "recovered"] as const) {
        for (const later of phase === "recovered" ? [true] : [false, true]) {
          const w = yield* world({ settings: SETTINGS });
          yield* w.start(PLACE, counterCall(name));
          yield* Effect.orDie(w.append(name, Boom.make({}), "old"));
          yield* w.deliver();
          const earlier = yield* w.facts(name);
          expect(earlier).toHaveLength(2);

          if (later) yield* pendingStart(w, name, phase === "recovered");
          const fault = startTrouble(
            name,
            phase === "claim" || phase === "recovered"
              ? { claim: "BadRow" }
              : { started: phase === "reply" ? { lost: "BadRow" } : "BadRow" },
          );
          yield* failStart(w, fault, later);
          expect(fault.failures).toHaveLength(1);
          expect(fault.calls.includes("check")).toBe(later || phase !== "claim");
          expect(yield* w.rows(PLACE)).toEqual([]);
          expect((yield* w.at(PLACE)).alarm).toBeUndefined();
          const calls = [...fault.calls];
          const facts = yield* w.facts(name);
          if (phase === "reply" || phase === "recovered")
            yield* expectClosed(w, name, earlier.length);
          else expect(facts).toEqual(earlier);
          yield* wakeAgain(w, name, alarmFirst);
          expect(fault.calls).toEqual(calls);
          expect(yield* w.facts(name)).toEqual(facts);
        }
      }
    }).pipe(Effect.scoped),
  check(8),
);

it.effect.prop(
  "R24 property: a bad inbox floor closes a new or recovered start once and refuses later mail",
  startInputs,
  ({ index, n, alarmFirst }) =>
    Effect.gen(function* () {
      const name = `c:${index}`;
      for (const later of [false, true]) {
        const w = yield* world({ settings: SETTINGS });
        if (later) yield* pendingStart(w, name, true);
        const fault = startTrouble(name, { floor: "BadRow" });
        yield* failStart(w, fault, later);
        yield* expectClosed(w, name);
        expect(yield* w.rows(PLACE)).toEqual([]);
        expect((yield* w.at(PLACE)).alarm).toBeUndefined();
        expect((yield* Effect.flip(w.append(name, Add.make({ n }), "late")))._tag).toBe(
          "AdmissionRefused",
        );
        yield* wakeAgain(w, name, alarmFirst);
        expect(fault.calls.filter((point) => point === "floor")).toHaveLength(1);
        expect(fault.calls).not.toContain("check");
        yield* expectClosed(w, name);
      }
    }).pipe(Effect.scoped),
  check(12),
);

it.effect.prop(
  "R25 property: a failed check or exit retries only cleanup across resets and leaves siblings running",
  { ...startInputs, later: pick([true, false]) },
  ({ index, n, alarmFirst, later }) =>
    Effect.gen(function* () {
      const name = `c:${index}`;
      for (const point of ["check", "exited"] as const) {
        // A cut stops the whole wake. The next instance must resume only this pid's cleanup.
        const cut = yield* world({ settings: SETTINGS });
        const interrupted = startTrouble(
          name,
          point === "check"
            ? { started: { lost: "BadRow" }, check: "cut" }
            : { floor: "BadRow", exited: "cut" },
        );
        yield* cut.arm(PLACE, interrupted);
        const exit = yield* Effect.exit(cut.start(PLACE, counterCall(name)));
        const facts = yield* cut.facts(name);
        expect(facts).toMatchObject([{ _tag: "started" }]);
        expect(yield* cut.rows(PLACE)).toMatchObject([
          { _tag: "ending", pid: facts[0]?.pid, check: point === "check" },
        ]);
        expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
        expect(interrupted.calls.at(-1)).toBe(point);
        const before = interrupted.calls.length;
        interrupted.restoreCleanup();
        yield* wakeAgain(cut, name, alarmFirst);
        expect(interrupted.calls.slice(before)).toEqual(
          point === "check" ? ["check", "exited"] : ["exited"],
        );
        yield* expectClosed(cut, name);
        expect(yield* cut.rows(PLACE)).toEqual([]);
        expect((yield* cut.at(PLACE)).alarm).toBeUndefined();

        for (const failure of ["StorageFailed", "BadRow", "lose"] as const) {
          if (point === "check" && failure === "lose") continue;
          const w = yield* world({ settings: SETTINGS });
          if (later) yield* pendingStart(w, name, false);
          yield* w.start(PLACE, counterCall("sibling"));
          yield* Effect.orDie(w.append("sibling", Add.make({ n }), "work"));
          const fault = startTrouble(
            name,
            point === "check" && failure !== "lose"
              ? { started: { lost: "BadRow" }, check: failure }
              : { floor: "BadRow", exited: failure === "lose" ? { lost: "Unreachable" } : failure },
          );
          yield* failStart(w, fault, later);
          const now = yield* Clock.currentTimeMillis;
          expect(runsOf(w.lab, "work")).toBe(1);
          expect(fault.failures).toHaveLength(2);
          expect(reported(w, fault.failures[1])).toBe(true);
          expect((yield* w.at(PLACE)).alarm).toBe(now + (failure === "BadRow" ? RECHECK : RETRY));
          expect(yield* w.facts(name)).toHaveLength(failure === "lose" ? 2 : 1);
          if (failure !== "BadRow") {
            yield* w.reset(PLACE);
            expect(yield* w.start(PLACE, counterCall(name))).toEqual({ _tag: "already_present" });
            fault.restoreCleanup();
          }
          yield* wakeAgain(w, name, alarmFirst);
          expect(fault.calls.filter((call) => call === "claim")).toHaveLength(1);
          expect(fault.calls.filter((call) => call === "floor")).toHaveLength(
            point === "check" ? 0 : 1,
          );
          expect((yield* w.rows(PLACE)).map((row) => row.process)).toEqual(["sibling"]);
          expect((yield* w.at(PLACE)).alarm).toBe(now + RECHECK);
          if (failure === "BadRow") expect(fault.failures).toHaveLength(2);
          else yield* expectClosed(w, name);
        }
      }
    }).pipe(Effect.scoped),
  check(8),
);

it.effect.prop(
  "R26 property: a temporary claim or floor failure retries with the same pid and serves mail",
  { ...startInputs, failure: pick(["Unreachable", "StorageFailed"]) },
  ({ index, n, alarmFirst, failure }) =>
    Effect.gen(function* () {
      const name = `c:${index}`;
      for (const phase of ["claim", "started", "floor"] as const) {
        const w = yield* world({ settings: SETTINGS });
        const fault = startTrouble(name, { [phase]: failure });
        yield* w.arm(PLACE, fault);
        const now = yield* Clock.currentTimeMillis;
        expect((yield* Effect.flip(w.start(PLACE, counterCall(name)))).reason._tag).toBe(failure);
        expect(fault.failures).toHaveLength(2);
        expect((yield* w.at(PLACE)).alarm).toBe(now + RETRY);
        const [pending] = yield* w.rows(PLACE);
        expect(pending?._tag).toBe("starting");
        yield* w.disarm(PLACE);
        yield* wakeAgain(w, name, alarmFirst);
        expect(yield* w.rows(PLACE)).toMatchObject([{ _tag: "live", pid: pending?.pid }]);
        expect(yield* w.facts(name)).toMatchObject([{ _tag: "started", pid: pending?.pid }]);
        yield* Effect.orDie(w.append(name, Add.make({ n }), "new"));
        yield* w.deliver();
        expect((yield* w.model(PLACE, name)).states["total"]).toBe(n);
      }
    }).pipe(Effect.scoped),
  check(10),
);

it.effect.prop(
  "N11 property: after the final output only normal exit is retried, and siblings keep their alarms",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      for (const exited of [
        "cut",
        "StorageFailed",
        { lost: "Unreachable" },
        { lost: "cut" },
      ] as const) {
        for (const sibling of [false, true]) {
          const name = "p:0";
          const w = yield* world({ settings: SETTINGS, programs: [finishing("press", true)] });
          const call = { ...counterCall(name), program: "finishing" };
          const started = yield* w.start(PLACE, call);
          if (sibling) yield* w.start(PLACE, { ...call, process: nameOf("sibling") });
          const fault = startTrouble(name, { exited });
          yield* w.arm(PLACE, fault);
          yield* w.append(name, Add.make({ n }), "last");
          const result = yield* Effect.exit(w.deliver());
          expect(Exit.isFailure(result)).toBe(
            exited === "cut" || (typeof exited === "object" && exited.lost === "cut"),
          );
          expect((yield* w.rows(PLACE)).find((row) => row.process === name)?._tag).toBe("finished");
          expect(yield* w.entries("outputs/" + name)).toHaveLength(1);
          expect((yield* w.at(PLACE)).alarm).toBe((yield* Clock.currentTimeMillis) + RETRY);
          fault.restoreCleanup();
          const waits = fault.waits.length;
          if (sibling) yield* w.append("sibling", Add.make({ n: 0 }), "work");
          yield* w.reset(PLACE);
          yield* w.ring(PLACE, 1);
          expect(fault.waits.slice(waits)).not.toContain("inbox/" + name);
          expect(w.lab.runs).toEqual(sibling ? ["last", "work"] : ["last"]);
          expect(w.outputs.filter((o) => o.stream === "outputs/" + name)).toHaveLength(1);
          expect((yield* w.facts(name)).filter((f) => f._tag === "exited")).toEqual([
            {
              _tag: "exited",
              pid: started._tag === "started" ? started.pid : "",
              reason: { _tag: "normal" },
            },
          ]);
          expect((yield* w.rows(PLACE)).map((r) => r.process)).toEqual(sibling ? ["sibling"] : []);
          expect((yield* w.at(PLACE)).alarm).toBe(
            sibling ? (yield* Clock.currentTimeMillis) + RECHECK : undefined,
          );
        }
      }
    }).pipe(Effect.scoped),
  check(5),
);
