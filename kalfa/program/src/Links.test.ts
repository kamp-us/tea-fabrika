// K1 to K12: links and exit signals. Every law runs in memory on every pull request: the memory journal, the memory records,
// `Process.layerMemory` and Effect's TestClock. A "signal" here is a fiber interrupt or a message in a mailbox; nothing sends a real one.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Fiber, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Process, Program } from "./index.ts";
import { land } from "./internal/signal.ts";
import {
  Die,
  EXIT_TARGETS,
  exitOf,
  exitsOf,
  graphs,
  LINK_CALLERS,
  LINK_TARGETS,
  LinkTo,
  labelOf,
  listing,
  listsExit,
  model,
  node,
  observe,
  reasons,
  SCHEMA_KINDS,
  SEED,
  Signal,
  settleOn,
  startNode,
  trapper,
  UnlinkFrom,
} from "./Links.test-support.ts";
import { downOf, drain, downsOf, startPid, watcher } from "./Monitor.test-support.ts";
import {
  between,
  bossSupervised,
  Spawn,
  End,
  calm,
  goodNames,
  kid,
  Lab,
  makeLab,
  nameOf,
  notesOf,
  open,
  pick,
  pidOf,
  policyOf,
  registryOf,
  runsOf,
  send,
  servicesOf,
  settle,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import { gatedPolicy } from "./Send.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

type Pid = typeof Process.Pid.Type;

type ExitReason = typeof Process.ExitReason.Type;

const KILLED: ExitReason = { _tag: "killed" };

const SHUTDOWN: ExitReason = { _tag: "shutdown" };

const CRASH: ExitReason = { _tag: "defect", class: "Crash" };

/** A process as the caller of a plain call. */
const as = (label: string, pid: Pid) => ({ name: label, pid });

/** Tells a node to link to `target`, and waits for its answer. */
const linkBy = (bench: ReturnType<typeof makeLab>["bench"], label: string, target: string) =>
  Effect.gen(function* () {
    const had = notesOf(bench, `${label}/links`).length;

    yield* send(nameOf(label), LinkTo.make({ target, dieOnce: false }));
    yield* until(
      () => notesOf(bench, `${label}/links`).length > had,
      `${label} linked to ${target}`,
    );
  });

// ---- K1: the landing rule

/** (h) One arrival: a partner's end with any reason, or a signal, at a receiver that traps or not. */
const arrivals = Arbitrary.all({
  kind: pick(["link", "exit"] as const),
  reason: reasons,
  signal: pick(["shutdown", "kill"] as const),
  traps: pick([true, false]),
});

// K1. Plant: end a non-trapping receiver on `normal`, and a `link normal` case is red; let `traps` catch `kill`, and an `exit kill` case is
// red; pass `kill` on as the reason, with no `killed`, and it is red; drop a trapped `normal`, and it is red.
it.effect.prop(
  "K1 property: the landing rule: for every drawn arrival, `kill` ends the receiver as `killed` whether it traps or not; `shutdown` is read as an Exit by a receiver that traps and ends one that does not as `shutdown`; a partner's `normal` is read by a receiver that traps and changes nothing at one that does not; any other reason of a partner is read by a receiver that traps and ends one that does not with that reason",
  { arrival: arrivals },
  ({ arrival }) =>
    Effect.sync(() => {
      if (arrival.kind === "exit") {
        const landed = land({ _tag: "exit", signal: arrival.signal }, arrival.traps);

        if (arrival.signal === "kill") {
          expect(landed, "kill is never trapped").toEqual({ _tag: "end", reason: KILLED });
        } else {
          expect(landed, "shutdown").toEqual({
            _tag: arrival.traps ? "trap" : "end",
            reason: SHUTDOWN,
          });
        }

        return;
      }

      const landed = land({ _tag: "link", reason: arrival.reason }, arrival.traps);

      if (arrival.traps) {
        expect(landed, "a receiver that traps reads every reason").toEqual({
          _tag: "trap",
          reason: arrival.reason,
        });
      } else if (arrival.reason._tag === "normal") {
        expect(landed, "normal ends nothing").toEqual({ _tag: "ignore" });
      } else {
        expect(landed, "the partner's reason ends the receiver").toEqual({
          _tag: "end",
          reason: arrival.reason,
        });
      }
    }),
  check(300),
);

// ---- K2: propagation follows the model

/** Starts a drawn graph's processes, makes its links from the drawn ends, then its first end, and compares what came of it with the model. */
const graphRun = (graph: Parameters<typeof model>[0]) => {
  const lab = makeLab();

  return Effect.gen(function* () {
    const process = yield* Process;
    const before: Array<Pid> = [];

    for (const [index, spec] of graph.nodes.entries()) {
      before.push(yield* startNode(labelOf(index), spec));
    }

    for (const [from, to] of graph.links) {
      yield* linkBy(lab.bench, labelOf(from), labelOf(to));
    }

    const at = before[graph.at] ?? (yield* Effect.die(new Error("no process at the end's index")));
    const name = nameOf(labelOf(graph.at));

    switch (graph.end) {
      case "die":
        yield* send(name, Die.make({ key: "end" }));
        break;
      case "kill":
      case "shutdown":
        yield* process.exit(at, graph.end, { id: "end" });
        break;
      case "terminate":
        yield* process.terminateChild(name, { id: "end" });
        break;
    }

    const want = model(graph);

    return { want, seen: yield* settleOn(observe(lab.bench, graph, before), want) };
  }).pipe(Effect.provide(servicesOf(lab)));
};

// K2. Plant: signal only a dead pid's direct partners, with no chain, and a graph of three in a row is red; end a partner with `shutdown` in
// place of the partner's reason, and a died or killed end is red; link one way only, and a link made from the far end is red; fire the links at
// the name's end in place of the pid's, and a supervised process that died is red, its partners told nothing.
it.effect.prop(
  "K2 property: propagation follows the model: for every drawn graph of 2 to 5 processes, each trapping or not and supervised or not, linked 0 to 8 times from either end with repeats and self-links, then ended once by a step that dies, `kill`, `shutdown` or `terminateChild`, each process is live, live again on a new pid, or ended with the model's reason, and the Exits each trapping process read, by sender and reason, are the model's",
  { graph: graphs },
  ({ graph }) =>
    Effect.gen(function* () {
      const { want, seen } = yield* graphRun(graph);

      expect(seen.after, "how each process is after the end").toEqual(want.after);
      expect(seen.read, "the Exits each process read").toEqual(want.read);
    }),
  check(50),
);

// ---- K3: a link on a name with no live process

// K3. Plant: link to a `restarting` name's last pid, and the restarting target is red, `linked`; link a child still in its init, and the
// starting target is red, `linked`, and its end later with the caller.
it.effect.prop(
  "K3 property: `noproc`: for every drawn target, a name never started, ended, owed a restart, or still in its init, `link` answers `noproc` at once and ties nothing: once that name is live again, the caller's end leaves it as it was; a live name answers `linked` with `whereis`'s pid, and the caller's `kill` ends it as `killed`",
  { target: pick(LINK_TARGETS) },
  ({ target }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf("target");
      const caller = yield* startNode("caller", { traps: true, supervised: false });
      let starting: Fiber.Fiber<unknown> | undefined;

      switch (target) {
        case "never":
          break;
        case "ended":
          yield* startNode("target", { traps: false, supervised: false });
          yield* process.terminateChild(name, { id: "end" });
          break;
        case "restarting":
          yield* startNode("target", { traps: false, supervised: true }, "10 minutes");
          yield* send(name, Die.make({ key: "once" }));
          yield* until(() => runsOf(lab.bench, "target/die:once") === 1, "the target died");
          yield* settle();
          break;
        case "starting":
          starting = yield* Effect.forkChild(
            process.startChild(
              { name, program: kid, args: calm("target", { initHold: true }) },
              { id: "kid" },
            ),
          );
          yield* until(() => runsOf(lab.bench, "target/init") === 1, "the target is in its init");
          break;
        case "live":
          yield* startNode("target", { traps: false, supervised: false });
          break;
      }

      const live = yield* pidOf(name);
      const answer = yield* process.link(name, as("caller", caller));

      if (target === "live") {
        expect(answer, "a live name: linked, with its pid").toEqual({
          _tag: "linked",
          pid: Option.getOrUndefined(live),
        });
      } else {
        expect(live, "no live pid").toEqual(Option.none());
        expect(answer, "no live process: noproc").toEqual({ _tag: "noproc" });
      }

      switch (target) {
        case "never":
          yield* startNode("target", { traps: false, supervised: false });
          break;
        case "ended":
          yield* process.startChild(
            { name, program: node, args: { label: "target" } },
            { id: "again" },
          );
          break;
        case "restarting":
          yield* TestClock.adjust("10 minutes");
          yield* untilEffect(pidOf(name), Option.isSome, "the target lives again");
          break;
        case "starting":
          yield* open(lab.bench, "target/init");
          yield* Fiber.join(starting ?? (yield* Effect.die(new Error("no start in flight"))));
          break;
        case "live":
          break;
      }

      const targetPid = yield* pidOf(name);

      expect(Option.isSome(targetPid), "the target is live").toBe(true);

      yield* process.exit(caller, "kill", { id: "kill-caller" });

      if (target === "live") {
        expect(
          yield* settleOn(pidOf(name), Option.none()),
          "the linked target ended with the caller",
        ).toEqual(Option.none());
        expect(
          Option.map(yield* exitOf(name), (exit) => exit.reason),
          "as killed",
        ).toEqual(Option.some(KILLED));
        return;
      }

      yield* settle();

      expect(yield* pidOf(name), "a noproc link tied nothing: the target lives on").toEqual(
        targetPid,
      );
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

// ---- K4: a signal to a pid that is not live

// K4. Plant: keep a pid in the table after it ends, so a signal acts on its entry, and the old pid is red: the name's new life reads it.
it.effect.prop(
  "K4 property: a signal to a dead pid does nothing: for every drawn target, a pid that ended, the old pid of a name live again on a new pid, or a pid never minted, `exit` with either signal leaves every process as it was: the same pid from `whereis`, no Exit read, nothing ended; the live pid, with `shutdown`, is read as an Exit by the trapping process, and with `kill` ends it as `killed`",
  { target: pick(EXIT_TARGETS), signal: pick(["shutdown", "kill"] as const) },
  ({ target, signal }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf("t");
      const first = yield* startNode("t", { traps: true, supervised: true });

      yield* send(name, Die.make({ key: "once" }));
      yield* untilEffect(
        pidOf(name),
        (pid) => Option.isSome(pid) && pid.value !== first,
        "the trapping process lives again on a new pid",
      );

      const now = Option.getOrThrow(yield* pidOf(name));
      const ended = yield* startNode("e", { traps: false, supervised: false });

      yield* process.terminateChild(nameOf("e"), { id: "end" });

      const pids: Record<(typeof EXIT_TARGETS)[number], Pid> = {
        ended,
        old: first,
        never: Process.Pid.make("never-minted"),
        live: now,
      };

      yield* process.exit(pids[target], signal, { id: "signal" });

      if (target === "live" && signal === "shutdown") {
        expect(
          yield* settleOn(
            Effect.sync(() => exitsOf(lab.bench, "t")),
            [Process.Exit.make({ reason: SHUTDOWN })],
          ),
          "the trapping process read the app's shutdown",
        ).toEqual([Process.Exit.make({ reason: SHUTDOWN })]);
        expect(yield* pidOf(name), "and lives").toEqual(Option.some(now));
        return;
      }

      if (target === "live") {
        expect(yield* settleOn(pidOf(name), Option.none()), "kill ended it").toEqual(Option.none());
        expect(
          Option.map(yield* exitOf(name), (exit) => exit.reason),
          "as killed",
        ).toEqual(Option.some(KILLED));
        return;
      }

      yield* settle();

      expect(yield* pidOf(name), "the live process kept its pid").toEqual(Option.some(now));
      expect(exitsOf(lab.bench, "t"), "it read no Exit").toEqual([]);
      expect(yield* pidOf(nameOf("e")), "the ended name stays ended").toEqual(Option.none());
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

// ---- K5: kill ends a process that traps

// K5. Plant: land `kill` through `traps`, and the target reads an Exit and lives: red.
it.effect(
  "K5 scenario: `kill` ends a process that traps: a trapping target of `exit(pid, kill)` reads nothing and ends `killed`, and its trapping partner reads `Exit { pid, killed }`",
  () => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const target = yield* startNode("target", { traps: true, supervised: false });
      const partner = yield* startNode("partner", { traps: true, supervised: false });
      const want = [Process.Exit.make({ pid: target, reason: KILLED })];

      expect(yield* process.link(nameOf("target"), as("partner", partner)), "linked").toEqual({
        _tag: "linked",
        pid: target,
      });

      yield* process.exit(target, "kill", { id: "kill" });

      expect(
        yield* settleOn(
          Effect.sync(() => exitsOf(lab.bench, "partner")),
          want,
        ),
        "the partner read the kill",
      ).toEqual(want);
      expect(exitsOf(lab.bench, "target"), "the target read nothing").toEqual([]);
      expect(yield* pidOf(nameOf("target")), "the target ended").toEqual(Option.none());
      expect(yield* exitOf(nameOf("target")), "as killed").toEqual(
        Option.some({ pid: target, reason: KILLED }),
      );
    }).pipe(Effect.provide(servicesOf(lab)));
  },
);

// ---- K6: a restart drops the links, and they fire before the wait

// K6. Plant: fire the links at the run's end in place of the restart's start, and the before-the-wait line is red; keep the links on the name
// across its lives, and the last line is red, a second Exit.
it.effect(
  "K6 scenario: a restart drops the links, and they fire before the wait: a trapping process linked to a supervised one reads `Exit { pid, defect }` while the ten-minute restart wait has not passed on the TestClock; after the restart, the supervised process's next death sends it nothing",
  () => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const boss = yield* startNode("boss", { traps: true, supervised: false });
      const first = yield* startNode("land", { traps: false, supervised: true }, "10 minutes");
      const name = nameOf("land");
      const want = [Process.Exit.make({ pid: first, reason: CRASH })];

      yield* linkBy(lab.bench, "boss", "land");
      yield* send(name, Die.make({ key: "one" }));

      expect(
        yield* settleOn(
          Effect.sync(() => exitsOf(lab.bench, "boss")),
          want,
        ),
        "the Exit came before the wait",
      ).toEqual(want);
      expect(yield* pidOf(name), "the restart is still owed").toEqual(Option.none());

      yield* TestClock.adjust("10 minutes");
      yield* untilEffect(pidOf(name), Option.isSome, "the second life is live");

      const second = Option.getOrThrow(yield* pidOf(name));

      yield* send(name, Die.make({ key: "two" }));
      yield* untilEffect(pidOf(name), Option.isNone, "the second life died");
      yield* TestClock.adjust("10 minutes");
      yield* untilEffect(
        pidOf(name),
        (pid) => Option.isSome(pid) && pid.value !== second,
        "the third life is live",
      );
      yield* settle();

      expect(exitsOf(lab.bench, "boss"), "the new life had no link: one Exit only").toEqual(want);
      expect(yield* pidOf(nameOf("boss")), "the trapping process lives").toEqual(Option.some(boss));
    }).pipe(Effect.provide(servicesOf(lab)));
  },
);

// ---- K7: link is a plain call, true on a step run again

// K7. Plant: put a pid in the table only once its life is ready, and the boot caller is red: its link dies; make `link` a saved tool, and the
// boot caller is red: the new pid is not linked, so it reads nothing.
it.effect.prop(
  "K7 property: link is plain and true on a step run again: for every drawn caller, a step of a live process and a step run again while a restarted life boots both link their own pid, so the target's `kill` reaches the caller as an Exit; a step of a raw run call, which no layer started, dies",
  { caller: pick(LINK_CALLERS) },
  ({ caller }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const target = yield* startNode("target", { traps: true, supervised: false });

      if (caller === "raw") {
        const ran = yield* Stream.make(LinkTo.make({ target: "target", dieOnce: false })).pipe(
          trapper({ label: "raw" }),
          Stream.runDrain,
          Effect.exit,
        );

        expect(Exit.isFailure(ran) && Cause.hasDies(ran.cause), "the raw run's link died").toBe(
          true,
        );
        expect(notesOf(lab.bench, "raw/links"), "and answered nothing").toEqual([]);
        return;
      }

      const first = yield* startNode("c", { traps: true, supervised: caller === "boot" });

      yield* send(nameOf("c"), LinkTo.make({ target: "target", dieOnce: caller === "boot" }));
      yield* until(
        () => notesOf(lab.bench, "c/links").length === (caller === "boot" ? 2 : 1),
        "every run of the link step answered",
      );
      yield* untilEffect(pidOf(nameOf("c")), Option.isSome, "the caller is live");

      const now = Option.getOrThrow(yield* pidOf(nameOf("c")));

      expect(now !== first, "a boot caller has a new pid").toBe(caller === "boot");

      yield* process.exit(target, "kill", { id: "kill" });

      const want = [Process.Exit.make({ pid: target, reason: KILLED })];

      expect(
        yield* settleOn(
          Effect.sync(() => exitsOf(lab.bench, "c")),
          want,
        ),
        "the caller's live pid was linked",
      ).toEqual(want);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(20),
);

// ---- K8: a link is a set, and unlink is both ways

// K8. Plant: keep a list of links in place of a set, and the twice case is red, two Exits; unlink one way only, and an unlink case whose
// victim is the one that unlinked is red.
it.effect.prop(
  "K8 property: a link is a set and `unlink` is both ways: after a second link from a drawn end, a partner's `kill` gives one Exit, not two; after `unlink` from a drawn end, the `kill` of a drawn side reaches the other side not at all",
  {
    kind: pick(["twice", "unlink"] as const),
    side: pick(["a", "b"] as const),
    victim: pick(["a", "b"] as const),
  },
  ({ kind, side, victim }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const pids = {
        a: yield* startNode("a", { traps: true, supervised: false }),
        b: yield* startNode("b", { traps: true, supervised: false }),
      };
      const other = (one: "a" | "b") => (one === "a" ? "b" : "a");

      yield* linkBy(lab.bench, "a", "b");

      if (kind === "twice") {
        yield* linkBy(lab.bench, side, other(side));
        yield* process.exit(pids[victim], "kill", { id: "kill" });

        const want = [Process.Exit.make({ pid: pids[victim], reason: KILLED })];

        yield* settleOn(
          Effect.sync(() => exitsOf(lab.bench, other(victim))),
          want,
        );
        yield* settle();

        expect(exitsOf(lab.bench, other(victim)), "one Exit for two links").toEqual(want);
        return;
      }

      yield* send(nameOf(side), UnlinkFrom.make({ pid: pids[other(side)] }));
      yield* until(
        () => notesOf(lab.bench, `${side}/unlinked`).length === 1,
        "the unlink step ended",
      );
      yield* process.exit(pids[victim], "kill", { id: "kill" });
      yield* untilEffect(pidOf(nameOf(victim)), Option.isNone, "the victim ended");
      yield* settle();

      expect(exitsOf(lab.bench, other(victim)), "the other side read nothing").toEqual([]);
      expect(yield* pidOf(nameOf(other(victim))), "and lives").toEqual(
        Option.some(pids[other(victim)]),
      );
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

// ---- K9: exit sends nothing twice

// K9. Plant: keep no answer of `exit` in the service, and the plain case is red, two Exits; send it as a plain call in a step, not a tool, and
// the step case is red, two Exits.
it.effect.prop(
  "K9 property: `exit` sends nothing twice: a step that sends `exit(pid, shutdown)` to a trapping process, then dies and runs again, leaves it one Exit, from the life that sent it; the plain service called twice with one id, by the app or a drawn process, sends once",
  { kind: pick(["step", "plain"] as const), byApp: pick([true, false]) },
  ({ kind, byApp }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const target = yield* startNode("t", { traps: true, supervised: false });

      if (kind === "step") {
        const sender = yield* startNode("s", { traps: false, supervised: true });

        yield* send(nameOf("s"), Signal.make({ pid: target, signal: "shutdown", dieOnce: true }));
        yield* until(() => notesOf(lab.bench, "s/sent").length === 2, "the step ran again");
        yield* settle();

        expect(exitsOf(lab.bench, "t"), "one Exit, from the life that sent it").toEqual([
          Process.Exit.make({ pid: sender, reason: SHUTDOWN }),
        ]);
        return;
      }

      const sender = Process.Pid.make("sender-pid");
      const options = byApp ? { id: "x" } : { id: "x", caller: as("sender", sender) };

      yield* process.exit(target, "shutdown", options);
      yield* process.exit(target, "shutdown", options);
      yield* until(() => exitsOf(lab.bench, "t").length >= 1, "the Exit arrived");
      yield* settle();

      expect(exitsOf(lab.bench, "t"), "one Exit").toEqual([
        byApp
          ? Process.Exit.make({ reason: SHUTDOWN })
          : Process.Exit.make({ pid: sender, reason: SHUTDOWN }),
      ]);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(20),
);

// ---- K10: the trap is listing

// K10. Plant: decide the trap by whether an Exit fits the input schema, and the copy is red: it reads the Exit; look only at the top-level
// union, and the nested kind is red: it ends.
it.effect.prop(
  "K10 property: the trap is listing: for every drawn input schema, the exit message alone, in a union, in a union of a union, a copy of it built apart, or no inputs, a process linked to a partner that dies traps exactly when the exit message is listed: it reads `Exit { pid, defect }` and lives, and its step that died on it runs again on the same Exit, saved before the step ran; else it ends with the partner's defect",
  { kind: pick(SCHEMA_KINDS) },
  ({ kind }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf("l");
      const answer = yield* process.startChild({ name, program: listing(kind, "l") }, { id: "l" });
      const listener =
        answer._tag === "started" ? answer.pid : yield* Effect.die(new Error("no listener"));
      const partner = yield* startNode("partner", { traps: false, supervised: false });

      expect(yield* process.link(nameOf("partner"), as("l", listener)), "linked").toEqual({
        _tag: "linked",
        pid: partner,
      });

      yield* send(nameOf("partner"), Die.make({ key: "once" }));

      if (listsExit(kind)) {
        const read = Process.Exit.make({ pid: partner, reason: CRASH });

        expect(
          yield* settleOn(
            Effect.sync(() => exitsOf(lab.bench, "l")),
            [read, read],
          ),
          "the Exit, read again from the journal by the step run again",
        ).toEqual([read, read]);
        expect(Option.isSome(yield* settleOn(pidOf(name), Option.some(listener))), "it lives").toBe(
          true,
        );
        return;
      }

      expect(yield* settleOn(pidOf(name), Option.none()), "it ended").toEqual(Option.none());
      expect(
        Option.map(yield* exitOf(name), (exit) => exit.reason),
        "with the partner's defect",
      ).toEqual(Option.some(CRASH));
      expect(exitsOf(lab.bench, "l"), "it read nothing").toEqual([]);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(20),
);

// ---- K11: the reused name

// K11. Plant: fire links only on a defect, and the linked case is red: the child outlives its parent's shutdown.
it.effect.prop(
  "K11 property: the reused name: a parent that linked its child and is ended by the app takes the child with it, as `shutdown`, and a new parent under the reused name finds no child and starts it again, `started` on a new pid; an unlinked child lives on, and the new parent cannot adopt it",
  { linked: pick([true, false]), drawn: goodNames },
  ({ linked, drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const parent = nameOf(drawn);
      const child = nameOf(`${drawn}/c`);
      const life = (answer: typeof Process.StartAnswer.Type) =>
        answer._tag === "started"
          ? Effect.succeed({ name: parent, pid: answer.pid })
          : Effect.die("no parent");
      const before = yield* life(
        yield* process.startChild(
          { name: parent, program: node, args: { label: drawn } },
          { id: "p1" },
        ),
      );
      const started = yield* process.startChild(
        { name: child, program: node, args: { label: `${drawn}/c` } },
        { id: "c", caller: before },
      );
      const first =
        started._tag === "started" ? started.pid : yield* Effect.die(new Error("no child"));

      if (linked) {
        yield* process.link(child, before);
      }

      yield* process.terminateChild(parent, { id: "tp" });

      const after = yield* life(
        yield* process.startChild(
          { name: parent, program: node, args: { label: drawn } },
          { id: "p2" },
        ),
      );

      if (linked) {
        expect(
          yield* settleOn(pidOf(child), Option.none()),
          "the child ended with its parent",
        ).toEqual(Option.none());
        expect(
          Option.map(yield* exitOf(child), (exit) => exit.reason),
          "as shutdown",
        ).toEqual(Option.some(SHUTDOWN));

        const again = yield* process.startChild(
          { name: child, program: node, args: { label: `${drawn}/c` } },
          { id: "c", caller: after },
        );

        expect(again._tag, "the new parent starts it again").toBe("started");
        expect(again._tag === "started" && again.pid !== first, "on a new pid").toBe(true);
        return;
      }

      yield* settle();

      expect(yield* pidOf(child), "an unlinked child lives on").toEqual(Option.some(first));
      expect(
        yield* process.startChild(
          { name: child, program: node, args: { label: `${drawn}/c` } },
          { id: "c", caller: after },
        ),
        "the new parent finds it",
      ).toEqual({
        _tag: "already_started",
        id: "id" in started ? started.id : undefined,
        pid: first,
      });

      for (const caller of [before, after]) {
        expect(yield* Effect.flip(process.terminateChild(child, { id: "tc", caller }))).toEqual(
          new Process.NotChild({ process: child }),
        );
      }
      expect(yield* pidOf(child), "neither pid can stop it").toEqual(Option.some(first));
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(20),
);

// ---- K12: a guard pipes on

class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {},
) {}

const guard = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  Effect.andThen(Effect.fail(new Refused()), call);

/** What the guarded process is told: link to the target and kill it, each through the guard. */
const Both = Schema.TaggedStruct("both", { target: Schema.String, pid: Process.Pid });

/** A trapping process whose step pipes the guard onto `link` and `exit`, and notes what each call did. */
const guarded = Program.make("guarded").pipe(
  Program.inputs(Schema.Union([Both, Process.Exit]), function* (message) {
    const lab = yield* Lab;

    if (message._tag === "exit") {
      return yield* lab.note("guarded/exits", message);
    }

    const linked = yield* guard(Process.link(nameOf(message.target))).pipe(
      Effect.as("linked"),
      Effect.catchTag("Refused", () => Effect.succeed("refused")),
    );
    const sent = yield* guard(Process.exit(message.pid, "kill")).pipe(
      Effect.as("sent"),
      Effect.catchTag("Refused", () => Effect.succeed("refused")),
    );

    yield* lab.note("guarded/calls", [linked, sent]);
  }),
);

// K12. Plant: do the plain link when the call is built rather than run, and the plain link line is red: the target's end reaches the caller.
it.effect(
  "K12 scenario: a guard pipes on: a stand-in guard on the plain `link` and `exit` and on `Process.link` and `Process.exit` in a step refuses with its own error; nothing is linked and no signal lands; the refused plain calls, run later with no guard, link and signal",
  () => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const target = yield* startNode("target", { traps: true, supervised: false });
      const caller = yield* startNode("caller", { traps: true, supervised: false });
      const victim = yield* startNode("victim", { traps: true, supervised: false });
      const link = process.link(nameOf("target"), as("caller", caller));
      const signal = process.exit(victim, "shutdown", { id: "g" });

      yield* settle();

      expect((yield* Effect.flip(guard(link)))._tag, "the plain link: the guard's error").toBe(
        "Refused",
      );
      expect((yield* Effect.flip(guard(signal)))._tag, "the plain exit: the guard's error").toBe(
        "Refused",
      );

      yield* process.startChild({ name: nameOf("guarded"), program: guarded }, { id: "guarded" });
      yield* send(nameOf("guarded"), Both.make({ target: "target", pid: victim }));
      yield* until(
        () => notesOf(lab.bench, "guarded/calls").length === 1,
        "the guarded step ended",
      );

      expect(notesOf(lab.bench, "guarded/calls"), "the step's calls: the guard's error").toEqual([
        ["refused", "refused"],
      ]);

      yield* settle();

      expect(exitsOf(lab.bench, "victim"), "no signal landed").toEqual([]);
      expect(yield* pidOf(nameOf("victim")), "the victim lives").toEqual(Option.some(victim));

      yield* process.exit(target, "kill", { id: "kill" });
      yield* untilEffect(pidOf(nameOf("target")), Option.isNone, "the target ended");
      yield* settle();

      expect(exitsOf(lab.bench, "caller"), "the plain link tied nothing").toEqual([]);
      expect(notesOf(lab.bench, "guarded/exits"), "the step's link tied nothing").toEqual([]);

      yield* process.startChild(
        { name: nameOf("target"), program: trapper, args: { label: "target" } },
        { id: "target-again" },
      );

      const now = Option.getOrThrow(yield* pidOf(nameOf("target")));

      expect((yield* link)._tag, "the refused link, run later, links").toBe("linked");

      yield* process.exit(now, "kill", { id: "kill-again" });

      const linkedWant = [Process.Exit.make({ pid: now, reason: KILLED })];

      expect(
        yield* settleOn(
          Effect.sync(() => exitsOf(lab.bench, "caller")),
          linkedWant,
        ),
        "the late link was real",
      ).toEqual(linkedWant);

      yield* signal;

      const signalWant = [Process.Exit.make({ reason: SHUTDOWN })];

      expect(
        yield* settleOn(
          Effect.sync(() => exitsOf(lab.bench, "victim")),
          signalWant,
        ),
        "the refused exit, run later, lands",
      ).toEqual(signalWant);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
);

// ---- K14 to K19: fix round 1

// K14. Plant: tag the exit message `EXIT`, and it is red.
it("K14 format: the exit message is tagged `exit`, lower case, as the package's other tags are", () => {
  expect(Process.Exit.make({ reason: SHUTDOWN }), "the tag").toEqual({
    _tag: "exit",
    reason: SHUTDOWN,
  });
  expect(Schema.is(Process.Exit)({ _tag: "exit", reason: SHUTDOWN }), "an exit message fits").toBe(
    true,
  );
  expect(Schema.is(Process.Exit)({ _tag: "EXIT", reason: SHUTDOWN }), "upper case does not").toBe(
    false,
  );
});

const Go = Schema.TaggedStruct("go", {});

/**
 * A supervised process whose step links `target`, dies on its first run, and on the run again at boot links again, then holds at the gate
 * `booter/boot`, so its new life is never ready.
 */
const booter = Program.supervise(
  Program.make("booter").pipe(
    Program.inputs(Go, function* () {
      const lab = yield* Lab;
      const runs = yield* lab.tick("booter/go");

      yield* lab.note("booter/links", yield* Process.link(nameOf("target")));

      if (runs === 1) {
        return yield* Effect.die(new Error("first run"));
      }

      yield* lab.gate("booter/boot");
    }),
  ),
  { restart: policyOf(3) },
);

// K15. Plant: end a life owed a restart with its old pid and defect even when a new pid was current, and it is red: the old pid and `Crash`.
it.effect(
  "K15 scenario: a restarted life that ends during its boot is recorded with its own pid: a supervised process whose step, run again at boot, links a target and holds, ends `killed` when the app kills the target, and `exitOf` names the boot pid, not the life that died first",
  () => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      // The target traps, so the first life's death leaves it live for the run again to link.
      const target = yield* startNode("target", { traps: true, supervised: false });
      const answer = yield* process.startChild(
        { name: nameOf("booter"), program: booter },
        { id: "b" },
      );
      const first =
        answer._tag === "started" ? answer.pid : yield* Effect.die(new Error("no start"));

      yield* send(nameOf("booter"), Go.make({}));
      yield* until(
        () => notesOf(lab.bench, "booter/links").length === 2,
        "the run again at boot linked",
      );

      expect(notesOf(lab.bench, "booter/links")[1], "the boot pid linked the live target").toEqual({
        _tag: "linked",
        pid: target,
      });
      yield* process.exit(target, "kill", { id: "kill" });

      const ended = yield* settleOn(
        Effect.map(
          exitOf(nameOf("booter")),
          Option.map((exit) => exit.reason),
        ),
        Option.some(KILLED),
      );

      expect(ended, "the boot life ended killed, by its link").toEqual(Option.some(KILLED));
      expect(
        Option.map(yield* exitOf(nameOf("booter")), (exit) => exit.pid !== first),
        "on its boot pid, not the first",
      ).toEqual(Option.some(true));
    }).pipe(Effect.provide(servicesOf(lab)));
  },
);

// K16. Plant: leave a pid current after it ended, and it is red: the ended name names the killed wait, not the defect.
it.effect(
  "K16 scenario: a kill while a restart is owed keeps the death: a supervised process that died and waits ten minutes, ended by the app past its shutdown time, is recorded with the pid that died and its defect",
  () => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf("waiter");
      const first = yield* startNode("waiter", { traps: false, supervised: true }, "10 minutes");

      yield* send(name, Die.make({ key: "once" }));
      yield* until(() => runsOf(lab.bench, "waiter/die:once") === 1, "it died");
      yield* settle();

      const ending = yield* Effect.forkChild(process.terminateChild(name, { id: "end" }));

      yield* settle();
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(ending);

      expect(yield* exitOf(name), "the pid that died, and its defect").toEqual(
        Option.some({ pid: first, reason: CRASH }),
      );
    }).pipe(Effect.provide(servicesOf(lab)));
  },
);

// K17. Plant: let a later ending signal replace the first one's reason, and it is red: `killed`.
it.effect(
  "K17 scenario: the first ending signal's reason wins: a process that does not trap, sent `shutdown` then `kill` by the app before it has ended, ends `shutdown`",
  () => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const target = yield* startNode("target", { traps: false, supervised: false });

      yield* process.exit(target, "shutdown", { id: "first" });
      yield* process.exit(target, "kill", { id: "second" });

      expect(
        yield* settleOn(exitOf(nameOf("target")), Option.some({ pid: target, reason: SHUTDOWN })),
        "the first reason",
      ).toEqual(Option.some({ pid: target, reason: SHUTDOWN }));
    }).pipe(Effect.provide(servicesOf(lab)));
  },
);

// K18. Plant: keep a name's exit answers when it starts again, and it is red: the new process's exit sends nothing.
it.effect.prop(
  "K18 property: a name started again keeps no exit answer: a process that sent `exit` under an id, ended, and a new process under its name that sends with the same id, by the app or in a step, sends again",
  { inStep: pick([true, false]) },
  ({ inStep }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const target = yield* startNode("t", { traps: true, supervised: false });
      const sendOnce = (pid: Pid) =>
        inStep
          ? Effect.gen(function* () {
              const had = notesOf(lab.bench, "s/sent").length;

              yield* send(
                nameOf("s"),
                Signal.make({ pid: target, signal: "shutdown", dieOnce: false }),
              );
              yield* until(() => notesOf(lab.bench, "s/sent").length > had, "the step sent");
            })
          : process.exit(target, "shutdown", { id: "x", caller: as("s", pid) });
      const first = yield* startNode("s", { traps: false, supervised: false });

      yield* sendOnce(first);
      yield* process.terminateChild(nameOf("s"), { id: "end" });

      const again = yield* process.startChild(
        { name: nameOf("s"), program: node, args: { label: "s" } },
        { id: "again" },
      );
      const second =
        again._tag === "started" ? again.pid : yield* Effect.die(new Error("no second start"));

      yield* sendOnce(second);

      const want = [
        Process.Exit.make({ pid: first, reason: SHUTDOWN }),
        Process.Exit.make({ pid: second, reason: SHUTDOWN }),
      ];

      expect(
        yield* settleOn(
          Effect.sync(() => exitsOf(lab.bench, "t")),
          want,
        ),
        "two lives, two signals",
      ).toEqual(want);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(10),
);

// K19. Plant: leave the back link when a pid ends, and it is red: the survivor's links still name the dead pid.
it.effect(
  "K19 scenario: an ended pid leaves no link behind: a trapping process linked to a partner that is killed holds no link to it after, from either end",
  () => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const survivor = yield* startNode("survivor", { traps: true, supervised: false });
      const partner = yield* startNode("partner", { traps: false, supervised: false });
      const registry = registryOf(process) ?? (yield* Effect.die(new Error("no registry")));

      yield* process.link(nameOf("partner"), as("survivor", survivor));

      expect(registry.linksOf(survivor), "linked").toEqual([partner]);

      yield* process.exit(partner, "kill", { id: "kill" });
      yield* untilEffect(pidOf(nameOf("partner")), Option.isNone, "the partner ended");
      yield* settle();

      expect(registry.linksOf(survivor), "the survivor holds no link to the dead pid").toEqual([]);
      expect(registry.linksOf(partner), "the dead pid is gone").toBeUndefined();
    }).pipe(Effect.provide(servicesOf(lab)));
  },
);

// ---- K20 to K23: terminateChild

const owners = pick(["app", "parent", "new life"] as const);

const parentLife = Effect.fnUntraced(function* (before?: Pid) {
  const name = nameOf("parent");
  if (before === undefined) {
    yield* (yield* Process).startChild({ name, program: bossSupervised }, { id: "parent" });
  } else {
    yield* send(name, Spawn.make({ cut: "before", child: "helper" }));
    yield* untilEffect(
      pidOf(name),
      (now) => Option.isSome(now) && now.value !== before,
      "parent restarted",
    );
  }
  return as(name, Option.getOrThrow(yield* pidOf(name)));
});

const recordExit = Effect.fnUntraced(function* (message: typeof Process.Exit.Type) {
  yield* (yield* Lab).note("worker/exits", message);
});

it.effect.prop(
  "K20 property: only the owner can end a child, and its one shutdown names the calling life or omits the app pid",
  { owner: owners, supervised: pick([true, false]), union: pick([true, false]), other: goodNames },
  ({ owner, supervised, union, other }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf("worker");
      const starter = owner === "app" ? undefined : yield* parentLife();
      const input = union ? Schema.Union([Go, Process.Exit]) : Process.Exit;
      const worker = Program.make("worker").pipe(
        Program.inputs(input, function* (message) {
          if (Schema.is(Process.Exit)(message)) {
            yield* recordExit(message);
          }
        }),
      );
      const program = supervised ? Program.supervise(worker, { restart: policyOf(1) }) : worker;

      yield* process.startChild({ name, program }, { id: "start", caller: starter });
      const child = Option.getOrThrow(yield* pidOf(name));
      const wrong = as(`other/${other}`, Process.Pid.make("other-pid"));

      expect(
        (yield* Effect.flip(process.terminateChild(name, { id: "wrong", caller: wrong })))._tag,
      ).toBe("NotChild");
      expect(yield* pidOf(name)).toEqual(Option.some(child));
      let caller = starter;

      if (owner === "new life") {
        caller = yield* parentLife(starter?.pid);
        expect(caller.pid).not.toBe(starter?.pid);
      }

      if (caller === undefined) {
        yield* process.terminateChild(name, { id: "end" });
      } else {
        expect(caller.pid).not.toBe(child);
        yield* send(nameOf("parent"), End.make({ child: name }));
        yield* until(() => notesOf(lab.bench, "boss/end").length > 0, "the parent answered");
        expect(notesOf(lab.bench, "boss/end")).toEqual(["ended"]);
      }

      expect(notesOf(lab.bench, "worker/exits")).toStrictEqual([
        Process.Exit.make(
          caller === undefined ? { reason: SHUTDOWN } : { pid: caller.pid, reason: SHUTDOWN },
        ),
      ]);
      expect(yield* exitOf(name)).toEqual(Option.some({ pid: child, reason: SHUTDOWN }));
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

const draining = Program.make("draining").pipe(
  Program.inputs(Schema.Union([Go, Process.Exit]), function* (message) {
    const lab = yield* Lab;

    yield* lab.note("read", message);
    yield* lab.gate(message._tag);
    yield* lab.note("done", message);
  }),
);

it.effect.prop(
  "K21 property: repeated stops close input once, drain earlier work before cleanup and wait for both within one shutdown time",
  {
    owner: owners,
    supervised: pick([true, false]),
    seconds: between(1, 10),
    hold: pick(["work", "cleanup", "neither"] as const),
  },
  ({ owner, supervised, seconds, hold }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf("draining");
      const program = supervised ? Program.supervise(draining, { restart: policyOf(1) }) : draining;
      const starter = owner === "app" ? undefined : yield* parentLife();

      yield* process.startChild(
        { name, program, shutdown: `${seconds} seconds` },
        { id: "start", caller: starter },
      );
      const pid = Option.getOrThrow(yield* pidOf(name));
      const caller = owner === "new life" ? yield* parentLife(starter?.pid) : starter;
      const go = Go.make({});
      const exit = Process.Exit.make(
        caller === undefined ? { reason: SHUTDOWN } : { pid: caller.pid, reason: SHUTDOWN },
      );

      yield* send(name, go);
      yield* until(() => notesOf(lab.bench, "read").length === 1, "the first step holds");
      yield* send(name, go);

      const stop = (id: string) => process.terminateChild(name, { id, caller });
      const calls = yield* Effect.forEach(["end", "end", "again"], (id) =>
        Effect.forkChild(stop(id)),
      );

      yield* settle();
      const late = yield* process
        .send(name, go, { id: "late" })
        .pipe(Effect.match({ onFailure: (error) => error, onSuccess: () => undefined }));

      expect(late).toMatchObject({ _tag: "NoProcess", process: name });
      yield* TestClock.adjust(seconds * 500);
      if (hold !== "work") {
        yield* open(lab.bench, "go");
        yield* until(() => notesOf(lab.bench, "read").length >= 3, "cleanup started");
      }

      yield* TestClock.adjust(seconds * 500 - 1);
      yield* settle();
      for (const call of calls) {
        expect(call.pollUnsafe()).toBeUndefined();
      }
      if (hold === "neither") {
        yield* open(lab.bench, "exit");
      } else {
        yield* TestClock.adjust(1);
      }
      for (const call of calls) {
        yield* until(() => call.pollUnsafe() !== undefined, "termination answered");
        yield* Fiber.join(call);
      }

      yield* stop("end");
      const all = [go, go, exit];
      expect(notesOf(lab.bench, "read")).toStrictEqual(hold === "work" ? [go] : all);
      expect(notesOf(lab.bench, "done")).toStrictEqual(
        hold === "work" ? [] : hold === "cleanup" ? [go, go] : all,
      );
      expect(yield* exitOf(name)).toEqual(
        Option.some({ pid, reason: hold === "neither" ? SHUTDOWN : KILLED }),
      );
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

it.effect.prop(
  "K22 property: a trapping child asked to stop during init, a policy decision or a restart wait drains without a shutdown message",
  { phase: pick(["starting", "down", "restarting"] as const), drawn: goodNames },
  ({ phase, drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf(drawn);
      const worker = Program.make("worker").pipe(
        Program.init(function* () {
          const bench = yield* Lab;
          yield* bench.tick("init");
          yield* bench.gate("init");
        }),
        Program.inputs(Process.Exit, recordExit),
      );
      const restart = phase === "down" ? gatedPolicy("yes") : policyOf(1, "1 second");
      const starting =
        phase === "starting"
          ? yield* Effect.forkChild(process.startChild({ name, program: worker }, { id: "init" }))
          : undefined;

      if (starting !== undefined) {
        yield* until(() => runsOf(lab.bench, "init") === 1, "init holds");
      } else {
        const program = Program.supervise(trapper, { restart });

        yield* process.startChild({ name, program, args: { label: "worker" } }, { id: "start" });
        yield* send(name, Die.make({ key: "once" }));
        yield* until(() => runsOf(lab.bench, "worker/die:once") === 1, "the first step died");
      }

      yield* settle();
      expect(yield* pidOf(name)).toEqual(Option.none());
      const ending = yield* Effect.forkChild(process.terminateChild(name, { id: "stop" }));

      yield* settle();
      if (phase === "starting") expect(ending.pollUnsafe()).toBeUndefined();
      else expect(ending.pollUnsafe()).toEqual(Exit.void);
      yield* open(lab.bench, phase === "starting" ? "init" : "policy");
      yield* TestClock.adjust("1 second");
      yield* until(() => ending.pollUnsafe() !== undefined, "the child drained");
      yield* Fiber.join(ending);
      if (starting !== undefined) {
        expect((yield* Fiber.join(starting))._tag).toBe("started");
      } else {
        expect(runsOf(lab.bench, "worker/die:once")).toBe(1);
      }
      yield* process.terminateChild(name, { id: "ended" });
      expect(Option.map(yield* exitOf(name), (exit) => exit.reason)).toEqual(
        Option.some(phase === "starting" ? SHUTDOWN : CRASH),
      );
      expect(notesOf(lab.bench, "worker/exits")).toEqual([]);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(12),
);

it.effect.prop(
  "K23 property: a dying shutdown step stays down, while a copy of the exit schema traps nothing",
  { kind: pick(SCHEMA_KINDS) },
  ({ kind }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf("listener");
      const exit = Process.Exit.make({ reason: SHUTDOWN });

      yield* process.startChild({ name, program: listing(kind, "listener") }, { id: "start" });
      yield* process.terminateChild(name, { id: "stop" });
      expect(notesOf(lab.bench, "listener/exits")).toStrictEqual(listsExit(kind) ? [exit] : []);
      expect(Option.map(yield* exitOf(name), (ended) => ended.reason)).toEqual(
        Option.some(listsExit(kind) ? CRASH : SHUTDOWN),
      );
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(20),
);

it.effect.prop(
  "N6 property: a finish respects an admitted stop, and a retired pid ignores later signals",
  { drawn: goodNames },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const how of ["trapped", "terminate", "shutdown", "kill"] as const) {
        const lab = makeLab();
        yield* Effect.gen(function* () {
          const process = yield* Process;
          const name = nameOf(drawn);
          const watch = nameOf("watch/" + drawn);
          const observer = yield* startPid(
            { name: watch, program: watcher, args: { label: "w" } },
            "observer",
          );
          const held = Effect.gen(function* () {
            yield* Process.finish;
            const l = yield* Lab;
            yield* l.note("held", true);
            yield* l.gate("go");
          });
          const program =
            how === "trapped"
              ? Program.make("trap").pipe(
                  Program.inputs(Schema.Union([Schema.Int, Process.Exit]), () => held),
                )
              : Program.make("plain").pipe(Program.inputs(Schema.Int, () => held));
          const pid = yield* startPid({ name, program }, "start");
          const ref = yield* process.monitor(name, {
            id: "m",
            caller: { name: watch, pid: observer },
          });
          yield* send(name, 1);
          yield* until(() => notesOf(lab.bench, "held").length === 1, "finish requested");
          if (how === "terminate") {
            const stop = yield* Effect.forkChild(process.terminateChild(name, { id: "end" }));
            let probe = 0;
            yield* untilEffect(
              Effect.suspend(() => Effect.exit(process.send(name, 2, { id: "probe-" + ++probe }))),
              Exit.isFailure,
              "input closed",
            );
            yield* open(lab.bench, "go");
            yield* Fiber.join(stop);
          } else {
            yield* process.exit(pid, how === "kill" ? "kill" : "shutdown", { id: "end" });
            yield* open(lab.bench, "go");
          }
          yield* until(() => downsOf(lab.bench, "w").length > 0, "down");
          yield* process.exit(pid, "kill", { id: "late" });
          yield* drain(lab.bench, watch, "w", "mark");
          const reason = how === "trapped" ? "normal" : how === "kill" ? "killed" : "shutdown";
          expect(downsOf(lab.bench, "w"), how).toEqual([
            downOf(ref, name, { pid, reason: { _tag: reason } }),
          ]);
        }).pipe(Effect.provide(servicesOf(lab)));
      }
    }),
  check(6),
);
