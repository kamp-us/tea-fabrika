// X2, X3 and M1 to M10: exit reasons as a watcher reads them, and monitors. Every law runs in memory on every pull request: the memory journal,
// the memory records, `Process.layerMemory`, and Effect's TestClock. A target reaches its watcher through the package's own mailbox, a stand-in
// for 2137's send.
import { expect, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Process } from "./index.ts";
import { exitsOf, startNode, UnlinkFrom } from "./Links.test-support.ts";
import {
  Ask,
  Asked,
  asker,
  Die,
  deaf,
  downOf,
  downsOf,
  drain,
  dyingMonitor,
  guard,
  inboxOf,
  Last,
  monitorRun,
  monitorRuns,
  peekPid,
  refsOf,
  registryIn,
  startPid,
  target,
  targetNotes,
  targetSupervised,
  Unwatch,
  Watch,
  watcher,
  watcherSupervised,
} from "./Monitor.test-support.ts";
import {
  between,
  calm,
  goodNames,
  kid,
  makeLab,
  nameOf,
  notesOf,
  open,
  pick,
  Poke,
  pidOf,
  SECRET,
  SEED,
  send,
  servicesOf,
  settle,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

const W = nameOf("w");

const T = nameOf("t");

/** Starts the watcher `w` and gives its caller, as a step of it would call. */
const startWatcher = Effect.map(
  startPid({ name: W, program: watcher, args: { label: "w" } }, "w"),
  (pid) => ({
    name: "w",
    pid,
  }),
);

/** Monitors `name` from the watcher `caller`, with the plain service. */
const monitorFrom = (
  caller: { readonly name: string; readonly pid: typeof Process.Pid.Type },
  name: string,
  id: string,
) => Effect.flatMap(Process, (process) => process.monitor(nameOf(name), { id, caller }));

// ---- X2 and M2: how a monitored pid ends, and what its watcher reads

/** How a target ends (plan (e)): let go while its terminate waits, killed past its shutdown time, dead on a defect, or dead under a policy. */
const ENDS = ["gentle", "killed", "defect", "supervised"] as const;

type End = (typeof ENDS)[number];

/** The exit reason each end gives. */
const REASONS: Record<End, typeof Process.ExitReason.Type> = {
  gentle: { _tag: "shutdown" },
  killed: { _tag: "killed" },
  defect: { _tag: "defect", class: "Crash" },
  supervised: { _tag: "defect", class: "Crash" },
};

/**
 * Starts the watcher and a target, monitors the target, then sends the target its last message: it sends `sends` pokes to the watcher and ends
 * as `end` says. Gives what the watcher read, up to a mark it is poked with last, the ref and the target's pid.
 */
const endRun = (end: End, sends: number, seconds: number) => {
  const lab = makeLab();

  return Effect.gen(function* () {
    const process = yield* Process;
    const caller = yield* startWatcher;
    const program = end === "supervised" ? targetSupervised(1, "10 minutes") : target;
    const pid = yield* startPid(
      { name: T, program, args: { label: "t" }, shutdown: `${seconds} seconds` },
      "t",
    );
    const ref = yield* monitorFrom(caller, "t", "m");

    yield* send(
      T,
      Last.make({
        to: "w",
        sends,
        ending: end === "gentle" ? "finish" : end === "killed" ? "block" : "die",
        wait: end === "gentle",
      }),
    );

    if (end === "gentle" || end === "killed") {
      yield* until(() => notesOf(lab.bench, "t/entered").length === 1, "the last step is mid-way");

      const stopping = yield* Effect.forkChild(process.terminateChild(T, { id: "end" }));

      yield* settle();

      if (end === "gentle") {
        yield* open(lab.bench, "t/go");
      } else {
        yield* TestClock.adjust(`${seconds} seconds`);
      }

      yield* Fiber.join(stopping);
    } else {
      yield* untilEffect(peekPid(T), Option.isNone, "the target died");
    }

    yield* drain(lab.bench, W, "w", "mark");

    return { inbox: inboxOf(lab.bench, "w"), ref, pid };
  }).pipe(Effect.provide(servicesOf(lab)));
};

/** The pokes a target sent, in order. */
const sent = (sends: number) =>
  Array.from({ length: sends }, (_, index) => ({ _tag: "poke", label: `sent-${index}` }));

// X2. Plant: forget to set `asked` in terminate, and the gentle end is red, `normal`; map a run that ended well always to `normal`, and the gentle
// end is red too.
it.effect.prop(
  "X2 property: each end gives its reason in the down message: a terminate the target's step finishes under gives `shutdown`, one past its shutdown time `killed`, a defect with no policy `defect` with the class, a supervised death `defect` with the class, each with the dead pid, and no down message holds the error's message",
  { end: pick(ENDS), sends: between(0, 2), seconds: between(1, 5) },
  ({ end, sends, seconds }) =>
    Effect.gen(function* () {
      const { inbox, ref, pid } = yield* endRun(end, sends, seconds);
      const downs = inbox.filter(Schema.is(Process.Down));

      expect(downs, `${end}: one down message, with its reason`).toEqual([
        downOf(ref, "t", { pid, reason: REASONS[end] }),
      ]);
      expect(JSON.stringify(downs).includes(SECRET), "no down message holds the message").toBe(
        false,
      );
    }),
  check(50),
);

// M2. Plant: fire the down message when `terminateChild` is called, before the gentle stop lets the step finish, and the gentle end is red, the
// down message before the pokes.
it.effect.prop(
  "M2 property: a down message comes after every message the pid sent the watcher: for 0 to 5 pokes a target's last step sends its watcher, then each end, the watcher reads the pokes in order, then the down message, then nothing else before the mark",
  { end: pick(ENDS), sends: between(0, 5), seconds: between(1, 5) },
  ({ end, sends, seconds }) =>
    Effect.gen(function* () {
      const { inbox, ref, pid } = yield* endRun(end, sends, seconds);

      expect(inbox, `${end}: the pokes, the down message, the mark`).toEqual([
        ...sent(sends),
        downOf(ref, "t", { pid, reason: REASONS[end] }),
        { _tag: "poke", label: "mark" },
      ]);
    }),
  check(50),
);

// ---- X3: a supervised pid's defect is written at the death

// X3. Plant: fire in `settle` instead of the restart hook, and the before-the-clock lines are red, no down message yet; overwrite the reason on
// the kill, and the ended line is red, `killed`.
it.effect.prop(
  "X3 property: a supervised pid's defect is written at the death: with a ten-second restart wait on the TestClock, before the clock moves the watcher holds its down message `defect` and `lastExit` says `restarting` with it; a terminate killed in the wait leaves `ended` with the dead pid and the defect, no second down message, no new pid and no `restart` record",
  { seconds: between(1, 5) },
  ({ seconds }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const registry = yield* registryIn;
      const caller = yield* startWatcher;
      const pid = yield* startPid(
        {
          name: T,
          program: targetSupervised(1, "10 seconds"),
          args: { label: "t" },
          shutdown: `${seconds} seconds`,
        },
        "t",
      );
      const ref = yield* monitorFrom(caller, "t", "m");
      const down = downOf(ref, "t", { pid, reason: { _tag: "defect", class: "Crash" } });

      yield* send(T, Die.make({ key: "once" }));
      yield* untilEffect(peekPid(T), Option.isNone, "the target died");
      yield* drain(lab.bench, W, "w", "before");

      expect(downsOf(lab.bench, "w"), "before the clock moves: the down message").toEqual([down]);
      expect(registry.lastExit(T), "before the clock moves: restarting, with the defect").toEqual({
        _tag: "restarting",
        last: pid,
        reason: { _tag: "defect", class: "Crash" },
      });

      const stopping = yield* Effect.forkChild(process.terminateChild(T, { id: "end" }));

      yield* settle();
      yield* TestClock.adjust(`${seconds} seconds`);
      yield* Fiber.join(stopping);
      yield* TestClock.adjust("10 seconds");
      yield* settle();
      yield* drain(lab.bench, W, "w", "after");

      expect(registry.lastExit(T), "after the kill: ended, with the defect").toEqual({
        _tag: "ended",
        last: pid,
        reason: { _tag: "defect", class: "Crash" },
      });
      expect(downsOf(lab.bench, "w"), "no second down message").toEqual([down]);
      expect(yield* pidOf(T), "no new pid").toEqual(Option.none());
      expect(
        yield* Effect.flatMap(SupervisorMemory, (memory) => memory.records),
        "no restart record",
      ).toEqual([]);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(20),
);

// ---- M1: a ref is bound to the pid

// M1. Plant: bind a monitor to the name, firing when the name ends, and the down line of the first death is red: a supervised death fires
// nothing.
it.effect.prop(
  "M1 property: a ref is bound to the pid: for a supervised target that dies 1 to 3 times, each monitor made while a life is live gets one down message with the pid `whereis` gave at the call, a monitor made after a restart binds to the new pid, and each ref fires once",
  { deaths: between(1, 3) },
  ({ deaths }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const caller = yield* startWatcher;

      yield* startPid(
        { name: T, program: targetSupervised(deaths, "0 millis"), args: { label: "t" } },
        "t",
      );

      const want: Array<unknown> = [];

      for (let death = 1; death <= deaths; death += 1) {
        const pid = yield* untilEffect(pidOf(T), Option.isSome, `life ${death} is live`).pipe(
          Effect.andThen(pidOf(T)),
          Effect.map(Option.getOrThrow),
        );
        const ref = yield* monitorFrom(caller, "t", `m-${death}`);

        want.push(downOf(ref, "t", { pid, reason: { _tag: "defect", class: "Crash" } }));
        yield* send(T, Die.make({ key: `${death}` }));
        yield* untilEffect(
          pidOf(T),
          (now) => Option.isSome(now) && now.value !== pid,
          `life ${death + 1} is live`,
        );
        yield* drain(lab.bench, W, "w", `death-${death}`);

        expect(
          downsOf(lab.bench, "w"),
          `death ${death}: one down message per death so far, each with its pid`,
        ).toEqual(want);
      }

      expect(
        new Set(downsOf(lab.bench, "w").map((down) => down.ref)).size,
        "each ref fired once",
      ).toBe(deaths);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(50),
);

// ---- M3: a name with no live process

/** A name with no live process (plan (h)). */
const NO_LIVE = ["never", "terminated", "defect", "restarting", "starting", "notStarted"] as const;

// M3. Plant: die when the name has no live pid, and every kind is red; bind a `restarting` name to its next pid, and the restarting kind is red,
// a second down message when that pid ends; queue nothing, and every kind is red.
it.effect.prop(
  "M3 property: a monitor on a name with no live process, never started, ended by terminate, ended on a defect, owed a restart, still in its init, or after `not_started`, answers a ref and queues a down message with `noproc` and no pid as the watcher's next message; a life that comes later under the name and ends sends nothing more",
  { kind: pick(NO_LIVE), drawn: goodNames },
  ({ kind, drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const caller = yield* startWatcher;
      const name = nameOf(`${drawn}/x`);
      const later = (() => {
        switch (kind) {
          case "never":
            return Effect.succeed(Effect.void);
          case "terminated":
            return startPid({ name, program: target, args: { label: "x" } }, "x").pipe(
              Effect.andThen(process.terminateChild(name, { id: "end" })),
              Effect.as(Effect.void),
            );
          case "defect":
            return startPid({ name, program: target, args: { label: "x" } }, "x").pipe(
              Effect.andThen(send(name, Die.make({ key: "once" }))),
              Effect.andThen(untilEffect(peekPid(name), Option.isNone, "the target died")),
              Effect.as(Effect.void),
            );
          case "restarting":
            return startPid(
              { name, program: targetSupervised(1, "10 minutes"), args: { label: "x" } },
              "x",
            ).pipe(
              Effect.andThen(send(name, Die.make({ key: "once" }))),
              Effect.andThen(untilEffect(peekPid(name), Option.isNone, "the target died")),
              Effect.andThen(settle()),
              // Later: the wait ends, the next life is live, and it is ended.
              Effect.as(
                TestClock.adjust("10 minutes").pipe(
                  Effect.andThen(
                    untilEffect(peekPid(name), Option.isSome, "the next life is live"),
                  ),
                  Effect.andThen(process.terminateChild(name, { id: "end" })),
                ),
              ),
            );
          case "starting":
            return Effect.forkChild(
              process.startChild(
                { name, program: kid, args: calm("x", { initHold: true }) },
                { id: "x" },
              ),
            ).pipe(
              Effect.tap(() =>
                until(() => (lab.bench.runs.get("x/init") ?? 0) === 1, "the init is running"),
              ),
              // Later: the init is let go, the life is live, and it is ended.
              Effect.map((starting) =>
                open(lab.bench, "x/init").pipe(
                  Effect.andThen(Fiber.join(starting)),
                  Effect.andThen(process.terminateChild(name, { id: "end" })),
                ),
              ),
            );
          case "notStarted":
            return process
              .startChild({ name, program: kid, args: calm("x", { initTyped: true }) }, { id: "x" })
              .pipe(Effect.as(Effect.void));
        }
      })();
      const after = yield* later;
      const ref = yield* monitorFrom(caller, name, "m");

      yield* drain(lab.bench, W, "w", "next");

      const inbox = inboxOf(lab.bench, "w");

      expect(inbox, `${kind}: the down message, then the poke after it`).toEqual([
        downOf(ref, name, "noproc"),
        { _tag: "poke", label: "next" },
      ]);
      expect(
        downsOf(lab.bench, "w").some((down) => "pid" in down),
        "no pid",
      ).toBe(false);

      yield* after;
      yield* settle();
      yield* drain(lab.bench, W, "w", "last");

      expect(downsOf(lab.bench, "w").length, `${kind}: nothing more`).toBe(1);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

// ---- M4: demonitor

/** A ref given to `demonitor` (plan (k)). */
const REFS = ["ownLive", "ownFired", "neverAnswered", "otherLive", "otherFired"] as const;

// M4. Plant: remove by ref without the owner check, and the other watcher's live kind is red; fail on a fired ref, and the fired kinds are red;
// keep a fired monitor, and the other watcher's fired kind is red, it dies.
it.effect.prop(
  "M4 property: `demonitor` stops the down message: on the caller's live ref nothing ever comes; on a ref that fired, the caller's or another watcher's, or one never answered, it does nothing; on another watcher's live ref it dies, and that watcher still gets its down message",
  { kind: pick(REFS), drawn: goodNames },
  ({ kind, drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const one = yield* startWatcher;
      const other = nameOf(`${drawn}/v`);
      const two = {
        name: other,
        pid: yield* startPid({ name: other, program: watcher, args: { label: "v" } }, "v"),
      };
      const pid = yield* startPid({ name: T, program: target, args: { label: "t" } }, "t");
      const ref =
        kind === "neverAnswered"
          ? Process.Ref.make("never-answered")
          : yield* monitorFrom(kind === "otherLive" || kind === "otherFired" ? two : one, "t", "m");
      const fires = kind === "ownFired" || kind === "otherFired";

      if (fires) {
        yield* process.terminateChild(T, { id: "end" });
      }

      const ended = yield* Effect.exit(process.demonitor(ref, { caller: one }));

      expect(Exit.isSuccess(ended), `${kind}: dies only on another watcher's live ref`).toBe(
        kind !== "otherLive",
      );

      if (!fires) {
        yield* process.terminateChild(T, { id: "end" });
      }

      yield* drain(lab.bench, W, "w", "mark");
      yield* drain(lab.bench, other, "v", "mark");

      const fired = downOf(ref, "t", { pid, reason: { _tag: "shutdown" } });

      expect(downsOf(lab.bench, "w"), `${kind}: what the caller read`).toEqual(
        kind === "ownFired" ? [fired] : [],
      );
      expect(downsOf(lab.bench, "v"), `${kind}: what the other watcher read`).toEqual(
        kind === "otherLive" || kind === "otherFired" ? [fired] : [],
      );
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

// ---- M5 and M9: drawn runs of calls against the plain model

// M5. Plant: queue a poke to the target on `monitor`, and a run with a monitor on a live target is red, the target counts one more.
it.effect.prop(
  "M5 property: the watched process is not told: for every drawn run of starts, ends, pokes, monitors and demonitors over three targets and two watchers, each target counts the same pokes, in the same order, with every monitor and demonitor taken out",
  { calls: monitorRuns },
  ({ calls }) =>
    Effect.gen(function* () {
      const watched = yield* monitorRun(calls);
      const plain = yield* monitorRun(
        calls.filter((call) => call.kind !== "monitor" && call.kind !== "demonitor"),
      );

      expect(targetNotes(watched.bench), "each target's counts").toEqual(targetNotes(plain.bench));
    }),
  check(100),
);

// M9. Plant: fire a pid's monitors in reverse creation order, and a run with two monitors on one pid by one watcher is red; keep a fired monitor,
// and a demonitor of it by the other watcher is red, it dies.
it.effect.prop(
  "M9 property: the table follows the model: for every drawn run of starts, ends, pokes, monitors and demonitors, each monitor's ref is its watcher and id's first one, each demonitor ends as the model says, and each watcher's down messages, in order, equal the model's",
  { calls: monitorRuns },
  ({ calls }) =>
    Effect.gen(function* () {
      const { pairs, model, bench } = yield* monitorRun(calls);

      for (const [index, pair] of pairs.entries()) {
        expect(pair.real, `call ${index}: ${JSON.stringify(pair.call)}`).toEqual(pair.want);
      }

      for (const [name, want] of model.downs) {
        expect(downsOf(bench, name), `${name}'s down messages`).toEqual(want);
      }
    }),
  check(100),
);

// ---- M6: a step that runs again finds the same monitor

/** Where a watcher's step is cut around its monitor (plan (d)). */
const CUTS = ["before", "afterExecute", "afterKept"] as const;

// M6. Plant: give the tool a fresh id on each run, and the cut after `execute` is red, two down messages; queue `noproc` before checking the kept
// answer, and the same cut on a name with no live process is red, two down messages.
it.effect.prop(
  "M6 property: a step that runs again finds the same monitor: for every cut of a supervised watcher's step, before the monitor, after the service answered but before the tool kept it, and after it was kept, on a live target or a name with no live process, every run read one ref, and one down message with that ref arrives",
  { cut: pick(CUTS), live: pick([true, false]) },
  ({ cut, live }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const pid = live
        ? Option.some(yield* startPid({ name: T, program: target, args: { label: "t" } }, "t"))
        : Option.none();

      yield* startPid({ name: W, program: watcherSupervised, args: { label: "w" } }, "w");
      yield* send(W, Watch.make({ name: "t", cut: cut === "afterExecute" ? "none" : cut }));
      yield* until(
        () => notesOf(lab.bench, "w/refs").length >= (cut === "afterKept" ? 2 : 1),
        "the watch step ended",
      );
      yield* untilEffect(pidOf(W), Option.isSome, "the watcher is live");

      if (live) {
        yield* process.terminateChild(T, { id: "end" });
      }

      yield* drain(lab.bench, W, "w", "mark");

      const refs = refsOf(lab.bench, "w");
      const [ref = Process.Ref.make("no-ref")] = refs;

      expect(new Set(refs).size, "every run read one ref").toBe(1);
      expect(downsOf(lab.bench, "w"), "one down message, with that ref").toEqual([
        downOf(
          ref,
          "t",
          Option.match(pid, {
            onNone: () => "noproc" as const,
            onSome: (pid) => ({ pid, reason: { _tag: "shutdown" } }),
          }),
        ),
      ]);
    }).pipe(
      Effect.provide(
        servicesOf(lab, { process: dyingMonitor(cut === "afterExecute" ? "t" : undefined) }),
      ),
    );
  },
  check(30),
);

// ---- M7: a monitor lives by the watcher's name

const WATCHER_ENDS = ["restarts", "reused"] as const;

// M7. Plant: hold a monitor by the watcher's pid, and the restart kind is red, no down message; hold it by the watcher's name string, and the
// reuse kind is red, the new process gets the old one's down message; keep the old start's monitors when it ends, and the reuse kind is red,
// the new process's demonitor of an old ref dies; keep the old start's answers, and the reuse kind is red, the same id answers the old ref.
it.effect.prop(
  "M7 property: a monitor lives by the watcher's name: a supervised watcher that dies and restarts after its monitor was kept still gets the down message; a new process under the name of a watcher that ended holds none of the old one's monitors and answers: a demonitor of an old ref does nothing, the old monitors send it nothing, and a monitor with an id the old one used is a new one, with its own down message",
  { kind: pick(WATCHER_ENDS) },
  ({ kind }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const pid = yield* startPid({ name: T, program: target, args: { label: "t" } }, "t");
      const first = yield* startPid(
        {
          name: W,
          program: kind === "restarts" ? watcherSupervised : watcher,
          args: { label: "w" },
        },
        "w",
      );

      yield* send(W, Watch.make({ name: "t", cut: "none" }));
      yield* until(() => notesOf(lab.bench, "w/refs").length === 1, "the watcher monitored");

      const [ref = Process.Ref.make("no-ref")] = refsOf(lab.bench, "w");
      const old = yield* monitorFrom({ name: "w", pid: first }, "t", "m");
      let label = "w";
      let fresh: typeof Process.Ref.Type | undefined;

      if (kind === "restarts") {
        yield* send(W, Die.make({ key: "once" }));
        yield* untilEffect(
          pidOf(W),
          (now) => Option.isSome(now) && now.value !== first,
          "the watcher restarted",
        );
      } else {
        yield* process.terminateChild(W, { id: "end-w" });

        const second = {
          name: "w",
          pid: yield* startPid({ name: W, program: watcher, args: { label: "w2" } }, "w2"),
        };
        const stopped = yield* Effect.exit(process.demonitor(ref, { caller: second }));

        expect(Exit.isSuccess(stopped), "a demonitor of the old start's ref does nothing").toBe(
          true,
        );

        fresh = yield* monitorFrom(second, "t", "m");

        expect(fresh, "the old start's id answers a new ref").not.toEqual(old);
        label = "w2";
      }

      yield* process.terminateChild(T, { id: "end-t" });
      yield* drain(lab.bench, W, label, "mark");

      expect(yield* pidOf(T), "the target ended").toEqual(Option.none());

      expect(downsOf(lab.bench, label), `${kind}: what the watcher's name gets`).toEqual(
        kind === "restarts"
          ? [ref, old].map((one) => downOf(one, "t", { pid, reason: { _tag: "shutdown" } }))
          : fresh === undefined
            ? []
            : [downOf(fresh, "t", { pid, reason: { _tag: "shutdown" } })],
      );
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(10),
);

// ---- M8: a watcher that cannot read a down message

const DEAF = ["notListed", "rawRun"] as const;

// M8. Plant: skip the check of the watcher's inputs, and the not-listed kind is red: the call answers a ref, and the watcher dies later.
it.effect.prop(
  "M8 property: a watcher that cannot read a down message dies at the call: a process whose inputs do not list `Process.Down`, and a raw run call, die in the step that called `monitor`, with a message naming the program, and no monitor is made: the target's end reaches nobody",
  { kind: pick(DEAF) },
  ({ kind }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const program = kind === "notListed" ? "deaf" : "asker";

      yield* startPid({ name: T, program: target, args: { label: "t" } }, "t");

      if (kind === "notListed") {
        yield* startPid({ name: nameOf("deaf"), program: deaf }, "deaf");
        yield* send(nameOf("deaf"), Ask.make({ name: "t" }));
        yield* until(() => notesOf(lab.bench, "deaf/asked").length === 1, "the deaf step asked");
      } else {
        yield* Stream.make(Ask.make({ name: "t" })).pipe(asker(), Stream.runDrain);
      }

      const [asked] = notesOf(lab.bench, `${program}/asked`).filter(Schema.is(Asked));

      expect(asked?._tag, `${kind}: the call died`).toBe("died");
      expect(
        asked?._tag === "died" ? asked.message : "",
        `${kind}: the message names the program`,
      ).toContain(program);

      yield* process.terminateChild(T, { id: "end" });
      yield* settle();

      if (kind === "notListed") {
        expect(
          Option.isSome(yield* pidOf(nameOf("deaf"))),
          "the deaf process lives on: nothing reached it",
        ).toBe(true);
      }
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(10),
);

// ---- M10: a guard pipes on

// M10. Plant: make the monitor when the plain call is built rather than run, and the plain line is red, a down message comes.
it.effect.prop(
  "M10 property: a guard pipes on: a stand-in guard on the plain `monitor` and on `Process.monitor` in a step refuses with its own error, no monitor is made, and the target's end sends no down message",
  { drawn: goodNames },
  ({ drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const caller = yield* startWatcher;
      const name = nameOf(drawn);

      yield* startPid({ name, program: target, args: { label: "t" } }, "t");

      const call = process.monitor(name, { id: "m", caller });

      yield* settle();

      const refused = yield* Effect.flip(guard(call));

      expect(refused._tag, "the plain call: the guard's error").toBe("Refused");

      yield* send(W, Watch.make({ name: drawn, cut: "guarded" }));
      yield* until(() => notesOf(lab.bench, "w/guarded").length === 1, "the guarded step ended");

      expect(notesOf(lab.bench, "w/guarded"), "the step's call: the guard's error").toEqual([
        "refused",
      ]);

      yield* process.terminateChild(name, { id: "end" });
      yield* drain(lab.bench, W, "w", "mark");

      expect(downsOf(lab.bench, "w"), "no monitor was made").toEqual([]);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(20),
);

// ---- M12: demonitor in a step

// M12. Plant: remove by ref without the owner check, and the other watcher's kind is red, the step's call ends well.
it.effect.prop(
  "M12 property: `Process.demonitor` in a watcher's step stops its own live monitor, so the target's end sends nothing, and on another watcher's live ref the step's call dies",
  { other: pick([false, true]) },
  ({ other }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;

      yield* startWatcher;

      const vee = nameOf("v");
      const two = {
        name: "v",
        pid: yield* startPid({ name: vee, program: watcher, args: { label: "v" } }, "v"),
      };

      yield* startPid({ name: T, program: target, args: { label: "t" } }, "t");

      const ref = other
        ? yield* monitorFrom(two, "t", "m")
        : yield* send(W, Watch.make({ name: "t", cut: "none" })).pipe(
            Effect.andThen(
              until(() => notesOf(lab.bench, "w/refs").length === 1, "the watcher monitored"),
            ),
            Effect.map(() => refsOf(lab.bench, "w")[0] ?? Process.Ref.make("no-ref")),
          );

      yield* send(W, Unwatch.make({ ref }));
      yield* until(() => notesOf(lab.bench, "w/unwatch").length === 1, "the unwatch step ended");

      expect(notesOf(lab.bench, "w/unwatch"), "how the step's demonitor ended").toEqual([
        other ? "died" : "ok",
      ]);

      yield* process.terminateChild(T, { id: "end" });
      yield* drain(lab.bench, W, "w", "mark");
      yield* drain(lab.bench, vee, "v", "mark");

      expect(downsOf(lab.bench, "w"), "the caller read nothing").toEqual([]);
      expect(downsOf(lab.bench, "v").length, "the other watcher still gets its own").toBe(
        other ? 1 : 0,
      );
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(10),
);

it.effect.prop(
  "N5 property: a normal end follows the replies and releases both peers without restarting",
  { sends: between(1, 5), reverse: pick([true, false]), repeats: between(1, 4) },
  ({ sends, reverse, repeats }) =>
    Effect.gen(function* () {
      for (const supervised of [false, true]) {
        const lab = makeLab();
        yield* Effect.gen(function* () {
          const p = yield* Process;
          const registry = yield* registryIn;
          const observer = yield* startWatcher;
          const program = supervised ? targetSupervised(2, 0) : target;
          const spec = { name: T, program, args: { label: "t" } };
          const pid = yield* startPid(spec, "first");
          const ref = yield* monitorFrom(observer, T, "watch");
          const peers = yield* Effect.forEach(["plain", "trap"], (name) =>
            Effect.map(startNode(name, { traps: name === "trap", supervised: false }), (other) => ({
              name: nameOf(name),
              pid: other,
            })),
          );
          for (const peer of peers) {
            for (let i = 0; i < repeats; i++) {
              const linked = yield* reverse ? p.link(T, peer) : p.link(peer.name, { name: T, pid });
              expect(linked).toEqual({ _tag: "linked", pid: reverse ? pid : peer.pid });
            }
          }
          yield* send(T, Poke.make({ label: "old" }));
          yield* send(T, Last.make({ ending: "normal", wait: false, to: "w", sends }));
          yield* untilEffect(peekPid(T), Option.isNone, "normal exit");
          yield* drain(lab.bench, W, "w", "mark");
          const reason = { _tag: "normal" } as const;
          expect(inboxOf(lab.bench, "w")).toEqual([
            ...sent(sends),
            downOf(ref, T, { pid, reason }),
            { _tag: "poke", label: "mark" },
          ]);
          expect(registry.lastExit(T)).toEqual({ _tag: "ended", last: pid, reason });
          expect(
            yield* Effect.flip(p.send(T, Poke.make({ label: "late" }), { id: "late" })),
          ).toEqual(new Process.NoProcess({ process: T }));
          for (const peer of peers) {
            expect(registry.linksOf(peer.pid)).toEqual([]);
            yield* send(peer.name, UnlinkFrom.make({ pid }));
            yield* until(() => notesOf(lab.bench, peer.name + "/unlinked").length === 1, "probe");
            expect(yield* pidOf(peer.name)).toEqual(Option.some(peer.pid));
          }
          expect(exitsOf(lab.bench, "trap")).toEqual([Process.Exit.make({ pid, reason })]);
          expect(yield* startPid(spec, "again")).not.toBe(pid);
          yield* send(T, Poke.make({ label: "new" }));
          yield* until(() => notesOf(lab.bench, "t").length === 2, "new child");
          expect(notesOf(lab.bench, "t")).toEqual([1, 1]);
        }).pipe(Effect.provide(servicesOf(lab)));
      }
    }),
  check(10),
);
