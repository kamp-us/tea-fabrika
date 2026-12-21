// D1 to D13: one process sends another a message by name. Every law runs in memory on every pull request: the memory journal, the memory
// records, `Process.layerMemory`, and Effect's TestClock for a restart policy's wait. A guard and a restart policy are stand-ins.
import { expect, it } from "@effect/vitest";
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Option, Result, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { Journal, Process, Program, Supervisor } from "./index.ts";
import { exitOf } from "./Links.test-support.ts";
import {
  CUTS,
  calm,
  goodNames,
  kid,
  Lab,
  makeLab,
  nameOf,
  notesOf,
  open,
  Poke,
  pick,
  pidOf,
  policyOf,
  runsOf,
  servicesOf,
  settle,
  tracker,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import {
  early,
  gatedPolicy,
  heardAt,
  heardBy,
  KEPT_FATES,
  listener,
  misfits,
  optionsOf,
  Ping,
  REFUSED_FATES,
  Relay,
  relay,
  relaySupervised,
  reuses,
  SEED,
  SENDERS,
  sendRuns,
  sending,
  TARGETS,
  witness,
} from "./Send.test-support.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

type Name = typeof Process.Name.Type;

/** A plain send by the app, whose answer is its exit: what a law reads of a send it expects to fail. */
const sendExit = (name: Name, message: unknown, id: string) =>
  Effect.exit(Effect.flatMap(Process, (process) => process.send(name, message, { id })));

/** The error of a failed send, as a law compares it: its tag and the name it carries. */
const failure = (
  exit: Exit.Exit<void, typeof Process.NoProcess.Type | typeof Process.SendConflict.Type>,
) =>
  Exit.isFailure(exit)
    ? Option.map(Cause.findErrorOption(exit.cause), (error) => ({
        _tag: error._tag,
        process: error.process,
      }))
    : Option.none();

const noProcess = (name: string) => Option.some({ _tag: "NoProcess", process: name });

/** What every dying step here dies with, as an exit reason names it. */
const CRASH = { _tag: "defect", class: "Crash" } as const;

/** The pid a start answered, for a law that knows it started. */
const pidIn = (answer: typeof Process.StartAnswer.Type) =>
  answer._tag === "started" ? answer.pid : undefined;

/** The restart and stop records the memory Supervisor kept. */
const records = Effect.flatMap(SupervisorMemory, (memory) => memory.records);

// ---- D1: a sent message arrives, in order, once

// D1. Plant: key the id table by id alone, so two senders' equal ids meet, and a message is missing; drop the id check, and a repeat arrives
// twice.
it.effect.prop(
  "D1 property: a sent message arrives, in order, once: for every drawn run of sends from the app and two processes to two live targets, each with an id from a small pool, a changed request conflicts, each target hears exactly the model's messages, each sender and id once, a repeat adding nothing, and each sender's messages in the order sent",
  { sends: sendRuns },
  ({ sends }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;

      for (const target of TARGETS) {
        yield* process.startChild(
          { name: nameOf(target), program: listener },
          { id: `start-${target}` },
        );
      }

      const first = new Map<string, string>();
      for (const sent of sends) {
        const key = sent.sender + "/" + sent.id;
        const target = first.get(key) ?? sent.target;
        first.set(key, target);
        const answer = yield* Effect.result(
          process.send(
            nameOf(sent.target),
            Ping.make({ to: sent.target, from: sent.sender, id: sent.id }),
            optionsOf(sent),
          ),
        );
        if (target !== sent.target)
          expect(answer).toEqual(
            Result.fail(new Process.SendConflict({ process: nameOf(sent.target) })),
          );
        else expect(answer).toEqual(Result.void);
      }

      const want = heardBy(sends);

      yield* until(
        () =>
          TARGETS.every(
            (target) => notesOf(lab.bench, heardAt(target)).length >= want[target].length,
          ),
        "every target heard its messages",
      );
      yield* settle();

      for (const target of TARGETS) {
        const heard = notesOf(lab.bench, heardAt(target));

        expect(heard.toSorted(), `${target} hears each message once`).toEqual(
          [...want[target]].toSorted(),
        );

        for (const sender of SENDERS) {
          const from = (list: ReadonlyArray<unknown>) =>
            list.filter((key) => typeof key === "string" && key.startsWith(`${sender}/`));

          expect(from(heard), `${target}: ${sender}'s messages in the order sent`).toEqual(
            from(want[target]),
          );
        }
      }
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(100),
);

// ---- D2: a step run again sends nothing twice

// D2. Plant: forget the id table's answer, and the cut after `execute` is red, two pokes; let the tool take a fresh key each run, and the same
// cut is red.
it.effect.prop(
  "D2 property: a step run again after a stop sends nothing twice: for every cut of a supervised relay's step, before the send, after the service answered but before the tool kept it, and after it was kept, the target hears the message once, and every answer the relay read is `sent`",
  { cut: pick(CUTS) },
  ({ cut }) => {
    const lab = makeLab();
    const watched = sending(cut === "afterExecute" ? "target" : undefined);

    return Effect.gen(function* () {
      const process = yield* Process;

      yield* process.startChild({ name: nameOf("target"), program: tracker }, { id: "target" });
      yield* process.startChild(
        { name: nameOf("relay"), program: relaySupervised },
        { id: "relay" },
      );
      yield* process.send(nameOf("relay"), Relay.make({ cut, to: "target", label: "once" }), {
        id: "go",
      });
      yield* until(
        () => runsOf(lab.bench, "relay/once") === 2,
        "the relay's step ran again after its first run died",
      );
      yield* until(
        () => notesOf(lab.bench, "relay/answers").length >= 1,
        "the relay read an answer",
      );
      yield* untilEffect(pidOf(nameOf("relay")), Option.isSome, "the relay is live again");
      yield* settle();

      expect(notesOf(lab.bench, "once"), "the target heard it once").toEqual([1]);
      expect(
        notesOf(lab.bench, "relay/answers").every((answer) => answer === "sent"),
        "every answer the relay read is sent",
      ).toBe(true);
    }).pipe(Effect.provide(servicesOf(lab, { process: watched.layer })));
  },
  check(50),
);

// ---- D3: a message is kept while a restart is owed

// D3. Plant: answer `NoProcess` for `restarting`, and the restarting fate is red; mark `restarting` before the policy answers, as before, and
// the down-then-no fate is red, the send succeeds and nothing reads it; offer to a `down` name without waiting, and the same fate is red.
it.effect.prop(
  "D3 property: a message is kept while a restart is owed: to a supervised target whose step died, during its policy's wait or while the policy is still asked and then says yes, the send answers and the next life reads the message after the step it ran again; while the policy is asked and then says no, the send waits for the answer, then fails `NoProcess` with the name, and nothing reads it",
  { fate: pick(KEPT_FATES), drawn: goodNames },
  ({ fate, drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf(drawn);
      const restart =
        fate === "restarting"
          ? policyOf(1, "1 minute")
          : gatedPolicy(fate === "downYes" ? "yes" : "no");
      const program = Program.supervise(kid, { restart });

      yield* process.startChild({ name, program, args: calm(drawn, { stepDies: 1 }) }, { id: "s" });
      yield* process.send(name, Poke.make({ label: "first" }), { id: "first" });
      yield* until(() => runsOf(lab.bench, `${drawn}/step`) === 1, "the step died");
      yield* settle();

      const sending = yield* Effect.forkChild(sendExit(name, Poke.make({ label: "kept" }), "kept"));

      yield* settle();

      if (fate === "restarting") {
        expect(sending.pollUnsafe(), "the send answers during the wait").toBeDefined();
        yield* TestClock.adjust("1 minute");
      } else {
        expect(sending.pollUnsafe(), "the send waits while the policy is asked").toBeUndefined();
        yield* open(lab.bench, "policy");
      }

      const exit = yield* Fiber.join(sending);

      if (fate === "downNo") {
        yield* settle();

        expect(failure(exit), "the policy said no: NoProcess").toEqual(noProcess(drawn));
        expect(notesOf(lab.bench, "kept"), "nothing reads it").toEqual([]);
        expect(yield* pidOf(name), "no live pid").toEqual(Option.none());
        return;
      }

      expect(Exit.isSuccess(exit), "the send answered").toBe(true);

      yield* until(() => notesOf(lab.bench, "kept").length === 1, "the next life read the message");

      expect(notesOf(lab.bench, "first"), "the step that died ran again first").toEqual([1]);
      expect(notesOf(lab.bench, "kept"), "then the kept message").toEqual([2]);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

// ---- D4: every other fate fails NoProcess and keeps nothing

/** Brings `drawn` to `fate`, then sends a poke labelled `lost`; then lets every process under the name go on, and starts a fresh one. */
const refusedRun = (fate: (typeof REFUSED_FATES)[number], drawn: string) => {
  const lab = makeLab();

  return Effect.gen(function* () {
    const process = yield* Process;
    const name = nameOf(drawn);
    let after: Effect.Effect<void, never, Process> = Effect.void;

    switch (fate) {
      case "neverStarted":
        break;
      case "starting": {
        const starting = yield* Effect.forkChild(
          process.startChild(
            { name, program: kid, args: calm(drawn, { initHold: true }) },
            { id: "s" },
          ),
        );

        yield* until(() => runsOf(lab.bench, `${drawn}/init`) === 1, "the init is running");
        after = Effect.andThen(
          open(lab.bench, `${drawn}/init`),
          Effect.asVoid(Fiber.join(starting)),
        );
        break;
      }
      case "startingAfterDeath": {
        const program = Program.supervise(kid, { restart: policyOf(1, "1 minute") });
        const starting = yield* Effect.forkChild(
          process.startChild({ name, program, args: calm(drawn, { initDies: 1 }) }, { id: "s" }),
        );

        yield* until(() => runsOf(lab.bench, `${drawn}/init`) === 1, "the init died once");
        yield* settle();
        after = Effect.andThen(TestClock.adjust("1 minute"), Effect.asVoid(Fiber.join(starting)));
        break;
      }
      case "terminating": {
        yield* process.startChild(
          { name, program: kid, args: calm(drawn, { hold: "open" }) },
          { id: "s" },
        );
        yield* process.send(name, Poke.make({ label: "held" }), { id: "held" });
        yield* until(
          () => notesOf(lab.bench, `${drawn}/entered`).length === 1,
          "the step is mid-way",
        );

        const stopping = yield* Effect.forkChild(process.terminateChild(name, { id: "t" }));

        yield* settle();
        after = Effect.andThen(open(lab.bench, drawn), Fiber.join(stopping)).pipe(Effect.orDie);
        break;
      }
      case "shutdown":
        yield* process.startChild({ name, program: kid, args: calm(drawn) }, { id: "s" });
        yield* process.terminateChild(name, { id: "t" });
        break;
      case "killed": {
        yield* process.startChild(
          { name, program: kid, args: calm(drawn, { hold: "never" }), shutdown: "1 second" },
          { id: "s" },
        );
        yield* process.send(name, Poke.make({ label: "held" }), { id: "held" });
        yield* until(
          () => notesOf(lab.bench, `${drawn}/entered`).length === 1,
          "the step is mid-way",
        );

        const stopping = yield* Effect.forkChild(process.terminateChild(name, { id: "t" }));

        yield* settle();
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(stopping);
        break;
      }
      case "noPolicy":
        yield* process.startChild(
          { name, program: kid, args: calm(drawn, { stepDies: 1 }) },
          { id: "s" },
        );
        yield* process.send(name, Poke.make({ label: "dies" }), { id: "dies" });
        yield* until(() => runsOf(lab.bench, `${drawn}/step`) === 1, "the step died");
        yield* settle();
        break;
      case "ranOut": {
        const program = Program.supervise(kid, { restart: policyOf(0) });

        yield* process.startChild(
          { name, program, args: calm(drawn, { stepDies: 1 }) },
          { id: "s" },
        );
        yield* process.send(name, Poke.make({ label: "dies" }), { id: "dies" });
        yield* until(() => runsOf(lab.bench, `${drawn}/step`) === 1, "the step died");
        yield* settle();
        break;
      }
    }

    const exit = yield* sendExit(name, Poke.make({ label: "lost" }), "lost");

    yield* after;
    yield* settle();

    if (Option.isNone(yield* pidOf(name))) {
      yield* process.startChild({ name, program: tracker }, { id: "fresh" });
    }

    yield* process.send(name, Poke.make({ label: "fresh" }), { id: "fresh" });
    yield* until(
      () => notesOf(lab.bench, "fresh").length === 1,
      "a process under the name read a later message",
    );
    yield* settle();

    return { exit, lost: notesOf(lab.bench, "lost") };
  }).pipe(Effect.provide(servicesOf(lab)));
};

// D4. Plant: offer to an `ended` name's mailbox, and the ended fates are red; accept a `starting` name, and the starting fate is red, the
// message read once the child is ready; ignore `Queue.offer`'s `false`, and the terminating fate is red; let a supervised init's death move a
// never-ready name to `restarting`, and the starting-after-a-death fate is red.
it.effect.prop(
  "D4 property: every other fate fails `NoProcess` and keeps nothing: to a name never started, still starting, starting after its supervised init died once, being terminated, ended by `terminateChild`, killed past its shutdown time, ended on a defect with no policy, or past its policy, the send fails `NoProcess` with the name, and no process under the name reads it, the one that was starting or a fresh one",
  { fate: pick(REFUSED_FATES), drawn: goodNames },
  ({ fate, drawn }) =>
    Effect.gen(function* () {
      const seen = yield* refusedRun(fate, drawn);

      expect(failure(seen.exit), `${fate}: NoProcess with the name`).toEqual(noProcess(drawn));
      expect(seen.lost, `${fate}: nothing reads it`).toEqual([]);
    }),
  check(50),
);

// ---- D5: a new process under an ended name reads none of the old one's messages

// D5. Plant: give a new start the old entry's mailbox, and the old line is red.
it.effect.prop(
  "D5 property: a new process under an ended name reads none of the old one's messages: a process killed with 0 to 3 messages unread, then a new process started under its name and sent 1 to 3 messages, reads exactly its own, in order, and none of the old ones",
  { unread: reuses.unread, fresh: reuses.fresh },
  ({ unread, fresh }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf("tracker:1");

      yield* process.startChild(
        { name, program: kid, args: calm("tracker:1", { hold: "never" }), shutdown: "1 second" },
        { id: "old" },
      );

      for (let index = 0; index <= unread; index += 1) {
        yield* process.send(name, Poke.make({ label: `old-${index}` }), { id: `old-${index}` });
      }

      yield* until(
        () => notesOf(lab.bench, "tracker:1/entered").length === 1,
        "the old step is mid-way",
      );

      const stopping = yield* Effect.forkChild(process.terminateChild(name, { id: "t" }));

      yield* settle();
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(stopping);
      yield* process.startChild({ name, program: tracker }, { id: "new" });

      for (let index = 0; index < fresh; index += 1) {
        yield* process.send(name, Poke.make({ label: `new-${index}` }), { id: `new-${index}` });
      }

      yield* until(
        () => notesOf(lab.bench, `new-${fresh - 1}`).length === 1,
        "the new process read its messages",
      );
      yield* settle();

      for (let index = 0; index < fresh; index += 1) {
        expect(notesOf(lab.bench, `new-${index}`), `new message ${index}, in order`).toEqual([
          index + 1,
        ]);
      }

      for (let index = 0; index <= unread; index += 1) {
        expect(notesOf(lab.bench, `old-${index}`), `old message ${index}: read by nobody`).toEqual(
          [],
        );
      }
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(50),
);

// ---- D6: start order matters

// D6. Plant: create an entry on a send to a free name, and the first answer is red; give an init a step's tool uses, and the init line is red,
// the child starts.
it.effect(
  "D6 scenario: start order matters: a relay's step that sends to a name not started yet reads `NoProcess`, and a step after the start sends and the target hears it; a child whose init sends dies as a tool used outside a step does, its start answers `not_started` with `defect`, and the target hears nothing",
  () => {
    // scenario: two fixed programs; the order of starts is the case.
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;

      yield* process.startChild({ name: nameOf("relay"), program: relay }, { id: "relay" });
      yield* process.send(
        nameOf("relay"),
        Relay.make({ cut: "none", to: "late", label: "too-soon" }),
        { id: "1" },
      );
      yield* until(
        () => notesOf(lab.bench, "relay/answers").length === 1,
        "the first send answered",
      );
      yield* process.startChild({ name: nameOf("late"), program: tracker }, { id: "late" });
      yield* process.send(
        nameOf("relay"),
        Relay.make({ cut: "none", to: "late", label: "in-time" }),
        { id: "2" },
      );
      yield* until(() => notesOf(lab.bench, "in-time").length === 1, "the target heard the second");

      expect(
        notesOf(lab.bench, "relay/answers"),
        "before the start: NoProcess; after: sent",
      ).toEqual(["NoProcess late", "sent"]);
      expect(notesOf(lab.bench, "too-soon"), "the send before the start kept nothing").toEqual([]);

      yield* process.startChild(
        { name: nameOf("listener:early"), program: listener },
        { id: "listener" },
      );

      const answer = yield* process.startChild(
        { name: nameOf("early"), program: early },
        { id: "early" },
      );

      yield* settle();

      expect(answer, "a send in an init dies: the child did not start").toEqual({
        _tag: "not_started",
        reason: { _tag: "defect", class: "Error" },
      });
      expect(notesOf(lab.bench, heardAt("early")), "the target heard nothing").toEqual([]);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
);

// ---- D7: the message is not checked at the call

// D7. Plant: check the message against the target's inputs in `send`, and the send line is red.
it.effect.prop(
  "D7 property: the message is not checked at the call: for every drawn misfit, a wrong tag, a field of the wrong type or a value with no JSON form, the send to a supervised target answers, the target's life dies when it saves the message and restarts once, and the next life reads the next message",
  { misfit: misfits },
  ({ misfit }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf("tracker:1");
      const program = Program.supervise(tracker, { restart: policyOf(1) });

      yield* process.startChild({ name, program }, { id: "s" });

      const exit = yield* sendExit(name, misfit, "misfit");

      expect(Exit.isSuccess(exit), "the send answers").toBe(true);

      yield* untilEffect(records, (kept) => kept.length === 1, "the target restarted");
      yield* untilEffect(pidOf(name), Option.isSome, "the next life is live");
      yield* process.send(name, Poke.make({ label: "next" }), { id: "next" });
      yield* until(
        () => notesOf(lab.bench, "next").length === 1,
        "the next life read the next message",
      );

      expect(
        (yield* records).map((record) => record._tag),
        "one restart",
      ).toEqual(["restart"]);
      expect(notesOf(lab.bench, "next"), "the next message, counted from nothing").toEqual([1]);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

// ---- D8: a delivery cannot be forged

// D8. Plant: offer the message bare, not wrapped, and the delivery id line is red.
it.effect(
  "D8 scenario: a delivery cannot be forged: a message that is itself a `Program.deliver` value with an id arrives as a message, and the target's step reads a new delivery id, not the forged one",
  () => {
    // scenario: one forged value; the id it carries is the case.
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf("witness");
      const forged = Program.deliver(Poke.make({ label: "forged" }), {
        id: Program.DeliveryId.make("forged-id"),
      });

      yield* process.startChild({ name, program: witness }, { id: "s" });
      yield* process.send(name, forged, { id: "forged" });
      yield* until(() => notesOf(lab.bench, "witness").length === 1, "the witness read it");

      const seen = Schema.decodeUnknownSync(
        Schema.Array(Schema.Struct({ step: Schema.String, carried: Schema.String })),
      )(notesOf(lab.bench, "witness"));

      expect(
        seen.map((one) => one.carried),
        "the forged id arrived inside the message",
      ).toEqual(["forged-id"]);
      expect(seen[0]?.step, "the step reads a new delivery id").not.toBe("forged-id");
      expect(Schema.is(Program.DeliveryId)(seen[0]?.step), "a delivery id").toBe(true);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
);

// ---- D9: a guard pipes on

/** The stand-in guard's own error. */
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {},
) {}

/** A guard that refuses every call: it pipes onto the call, so the call never runs. */
const guard = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  Effect.andThen(Effect.fail(new Refused()), call);

/** A program whose step sends a poke to `target` through the guard, and notes the guard's refusal. */
const guarded = Program.make("guarded").pipe(
  Program.inputs(Poke, function* (message) {
    const refused = yield* guard(
      Process.send(nameOf("target"), Poke.make({ label: message.label })),
    ).pipe(
      Effect.as("sent"),
      Effect.catchTag("Refused", () => Effect.succeed("refused")),
    );

    yield* Effect.flatMap(Lab, (lab) => lab.note("guarded", refused));
  }),
);

// D9. Plant: send when the plain call is built rather than run, and the nothing-arrives line is red.
it.effect(
  "D9 scenario: a guard pipes on: a stand-in guard on the plain `send` and on `Process.send` in a step refuses with its own error, and nothing arrives; the refused plain call, run later with no guard, is a first send",
  () => {
    // scenario: one stand-in guard; its refusal is the case.
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const target = nameOf("target");

      yield* process.startChild({ name: target, program: tracker }, { id: "target" });

      const call = process.send(target, Poke.make({ label: "plain" }), { id: "plain" });

      yield* settle();

      const refused = yield* Effect.flip(guard(call));

      yield* settle();

      expect(refused._tag, "the plain call: the guard's error").toBe("Refused");
      expect(notesOf(lab.bench, "plain"), "the plain call sent nothing").toEqual([]);

      yield* process.startChild({ name: nameOf("guarded"), program: guarded }, { id: "g" });
      yield* process.send(nameOf("guarded"), Poke.make({ label: "in-step" }), { id: "go" });
      yield* until(() => notesOf(lab.bench, "guarded").length === 1, "the guarded step ended");
      yield* settle();

      expect(notesOf(lab.bench, "guarded"), "the step's call: the guard's error").toEqual([
        "refused",
      ]);
      expect(notesOf(lab.bench, "in-step"), "the step's call sent nothing").toEqual([]);

      yield* call;
      yield* until(
        () => notesOf(lab.bench, "plain").length === 1,
        "the refused call, run now, sent",
      );
    }).pipe(Effect.provide(servicesOf(lab)));
  },
);

// ---- D10: a sender's answers are forgotten when its name starts again

// D10. Plant: do not forget `sends` on a start, and the new line is red: the new message is swallowed as a repeat.
it.effect.prop(
  "D10 property: a sender's answers are forgotten when its name starts again: a process that sent 1 to 3 messages under its ids, ended, and a new process under its name that sends with the same ids, delivers every one of its messages",
  { count: reuses.fresh },
  ({ count }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const sender = nameOf("p:1");
      const target = nameOf("target");
      const live = (answer: typeof Process.StartAnswer.Type) =>
        answer._tag === "started"
          ? Effect.succeed({ name: sender, pid: answer.pid })
          : Effect.die("no sender");

      yield* process.startChild({ name: target, program: tracker }, { id: "target" });

      for (const life of ["old", "new"] as const) {
        const caller = yield* live(
          yield* process.startChild({ name: sender, program: tracker }, { id: life }),
        );

        for (let index = 0; index < count; index += 1) {
          yield* process.send(target, Poke.make({ label: `${life}-${index}` }), {
            id: `id-${index}`,
            caller,
          });
        }

        yield* process.terminateChild(sender, { id: `end-${life}` });
      }

      yield* until(
        () => notesOf(lab.bench, `new-${count - 1}`).length === 1,
        "the new sender's messages arrived",
      );

      for (let index = 0; index < count; index += 1) {
        expect(notesOf(lab.bench, `old-${index}`).length, `old message ${index}`).toBe(1);
        expect(notesOf(lab.bench, `new-${index}`).length, `new message ${index}`).toBe(1);
      }
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(20),
);

// ---- D11: a name that ends while down lets its waiting sends go

/** How a down name ends with no answer from its policy: killed by its parent, or the layer's scope closing. */
const DOWN_ENDS = ["killed", "layerClosed"] as const;

// D11. Plant: end the name in `settle` by setting its life alone, not through `move`, and both ends are red: the send never answers; end a
// killed down name with the kill's reason in place of its defect, and the killed case's record line is red.
it.effect.prop(
  "D11 property: a name that ends while down lets its waiting sends go: to a supervised target whose step died and whose policy is never answered, a send waits; when the name is killed past its shutdown time, or the layer's scope closes, the send fails `NoProcess` with the name, and nothing reads it; a killed name records the pid that died and its defect",
  { how: pick(DOWN_ENDS), drawn: goodNames },
  ({ how, drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const name = nameOf(drawn);
      const scope = yield* Scope.make();
      const services = yield* Layer.buildWithScope(servicesOf(lab), scope);
      const run = <A, E, R extends Process | Journal | Lab | SupervisorMemory | Supervisor>(
        effect: Effect.Effect<A, E, R>,
      ) => Effect.provideContext(effect, services);
      const program = Program.supervise(kid, { restart: gatedPolicy("yes") });

      const started = yield* run(
        Effect.flatMap(Process, (process) =>
          Effect.tap(
            process.startChild(
              { name, program, args: calm(drawn, { stepDies: 1 }), shutdown: "1 second" },
              { id: "s" },
            ),
            () => process.send(name, Poke.make({ label: "first" }), { id: "first" }),
          ),
        ),
      );
      yield* until(() => runsOf(lab.bench, `${drawn}/step`) === 1, "the step died");
      yield* settle();

      const sending = yield* Effect.forkChild(
        run(sendExit(name, Poke.make({ label: "kept" }), "kept")),
      );

      yield* settle();

      expect(sending.pollUnsafe(), "the send waits while the policy is asked").toBeUndefined();

      if (how === "killed") {
        const stopping = yield* Effect.forkChild(
          run(Effect.flatMap(Process, (process) => process.terminateChild(name, { id: "t" }))),
        );

        yield* settle();
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(stopping);

        expect(
          yield* run(exitOf(name)),
          "killed while down: the pid that died, and its defect",
        ).toEqual(Option.some({ pid: pidIn(started), reason: CRASH }));
      } else {
        yield* Scope.close(scope, Exit.void);
      }

      yield* until(() => sending.pollUnsafe() !== undefined, "the waiting send answered");

      expect(failure(yield* Fiber.join(sending)), `${how}: NoProcess`).toEqual(noProcess(drawn));
      expect(notesOf(lab.bench, "kept"), `${how}: nothing reads it`).toEqual([]);
    });
  },
  check(30),
);

// ---- D12: a refused send's repeat keeps its first answer

// D12. Plant: keep a send's answer only when it was offered, and the repeat line is red: the repeat after the start delivers.
it.effect.prop(
  "D12 property: a repeat of a refused send keeps its first answer: a send to a name not started yet fails `NoProcess`; after the name is started, 1 to 3 repeats with the same id each fail `NoProcess` and deliver nothing, and a send with a new id is delivered",
  { repeats: reuses.fresh, drawn: goodNames },
  ({ repeats, drawn }) => {
    const lab = makeLab();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf(drawn);

      expect(
        failure(yield* sendExit(name, Poke.make({ label: "same" }), "same")),
        "before the start",
      ).toEqual(noProcess(drawn));

      yield* process.startChild({ name, program: tracker }, { id: "later" });

      for (let repeat = 1; repeat <= repeats; repeat += 1) {
        expect(
          failure(yield* sendExit(name, Poke.make({ label: "same" }), "same")),
          `repeat ${repeat}: the first answer`,
        ).toEqual(noProcess(drawn));
      }

      yield* process.send(name, Poke.make({ label: "new" }), { id: "new" });
      yield* until(() => notesOf(lab.bench, "new").length === 1, "the new id was delivered");
      yield* settle();

      expect(notesOf(lab.bench, "same"), "no repeat delivered").toEqual([]);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  check(30),
);

// ---- D13: a policy's no ends the name before the Stop record

/** A Supervisor whose stop record waits until `stopped` is done, and whose restart records are kept nowhere. */
const slowStop = (stopped: Deferred.Deferred<void>) =>
  Layer.succeed(
    Supervisor,
    Supervisor.of({
      record: (entry) => (entry._tag === "stop" ? Deferred.await(stopped) : Effect.void),
    }),
  );

// D13. Plant: tell the hooks nothing when the policy says no, and the record line is red; end the name as `shutdown` when the policy says no,
// and the record line is red too.
it.effect.prop(
  "D13 property: a policy's no closes the mailbox before release: while a supervised target's Stop record is still being written after its policy ran out, the name records the pid that died and its defect, a send to its name fails `NoProcess` at once, and a new start waits for release",
  { drawn: goodNames },
  ({ drawn }) => {
    const lab = makeLab();
    const stopped = Deferred.makeUnsafe<void>();

    return Effect.gen(function* () {
      const process = yield* Process;
      const name = nameOf(drawn);
      const program = Program.supervise(kid, { restart: policyOf(0) });

      const started = yield* process.startChild(
        { name, program, args: calm(drawn, { stepDies: 1 }) },
        { id: "s" },
      );

      yield* process.send(name, Poke.make({ label: "dies" }), { id: "dies" });
      yield* until(() => runsOf(lab.bench, `${drawn}/step`) === 1, "the step died");
      yield* settle();

      expect(yield* exitOf(name), "the policy said no: the pid that died, and its defect").toEqual(
        Option.some({ pid: pidIn(started), reason: CRASH }),
      );

      const sending = yield* Effect.forkChild(sendExit(name, Poke.make({ label: "lost" }), "lost"));

      yield* settle();

      expect(
        sending.pollUnsafe(),
        "the send answers while the Stop record is written",
      ).toBeDefined();
      expect(failure(yield* Fiber.join(sending)), "NoProcess").toEqual(noProcess(drawn));

      const starting = yield* Effect.forkChild(
        process.startChild({ name, program: tracker }, { id: "again" }),
      );

      yield* settle();

      expect(
        starting.pollUnsafe(),
        "the start answers while the Stop record is written",
      ).toBeDefined();
      expect((yield* Fiber.join(starting))._tag, "the name stays held").toBe("already_present");

      yield* Deferred.succeed(stopped, undefined);
      yield* settle();
      const fresh = yield* process.startChild({ name, program: tracker }, { id: "fresh" });
      expect(fresh._tag, "the name is free after cleanup").toBe("started");

      expect(notesOf(lab.bench, "lost"), "nothing reads it").toEqual([]);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(Journal.layerMemory, slowStop(stopped), lab.layer, Process.layerMemory()),
      ),
    );
  },
  check(30),
);

it.effect.prop(
  "S3 memory compares a repeated send with its original body, even after refusal",
  { drawn: goodNames },
  ({ drawn }) =>
    Effect.gen(function* () {
      const name = nameOf(drawn);
      const body = { label: drawn };
      const run = () => sendExit(name, body, "same");
      expect(failure(yield* run())).toEqual(noProcess(name));
      body.label += "changed";
      expect(failure(yield* run())).toEqual(Option.some({ _tag: "SendConflict", process: name }));
      expect(failure(yield* sendExit(name, { label: drawn }, "same"))).toEqual(noProcess(name));
    }).pipe(Effect.provide(servicesOf(makeLab()))),
  check(10),
);
