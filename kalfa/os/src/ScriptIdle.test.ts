import { expect, it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Deferred, Duration, Effect, Equal, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { blank, world } from "./Bindings.test-support.ts";
import { job as jobOf } from "./Confirmation.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { native } from "./Pack.test-support.ts";
import { review, saves, send, setup } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { still } from "./Still.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const pace = Duration.toMillis(recheck);
const round = Effect.andThen(TestClock.adjust(recheck), still);
const rounds = (count: number) => Effect.repeat(round, { times: count - 1 });
/** How many rows each stream of the whole Ledger holds. */
const sizes = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  const all: Record<string, number> = {};
  for (const name of yield* Stream.runCollect(ledger.streams("")))
    all[name] = (yield* read(ledger, name)).length;
  return all;
});
/** The sizes once nothing was saved for three rounds. */
const atRest = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  let last = yield* sizes(ledger);
  let same = 0;
  for (let tries = 0; same < 3 && tries < 60; tries++) {
    yield* round;
    const now = yield* sizes(ledger);
    same = Equal.equals(now, last) ? same + 1 : 0;
    last = now;
  }
  return same < 3 ? yield* Effect.die(new Error("the ledger never came to rest")) : last;
});
/** The wake-ups a job was sent: their receipts, and what is in its inbox. */
const wakeUps = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  { name, id }: { readonly name: string; readonly id: string },
) {
  const mine = (row: { readonly body: unknown }) =>
    (row.body as { send?: { issuer: string } }).send?.issuer === id;
  const mail = (yield* read(ledger, "inbox/" + name)).filter(mine);
  const sends = (yield* read(ledger, "os/sends")).filter(
    (row) => mine(row) && (row.body as { to: { id: string } }).to.id === id,
  );
  return { mail, sends };
});

// I1. Plant: set the saved timer again after a look that found nothing.
it.effect(
  "I1 a thousand empty looks of a waiting job, and of the script inside it, add no row to any stream",
  () =>
    Effect.gen(function* () {
      const f = yield* setup({ id: 1, word: 1, order: true }, [send, review]);
      yield* rounds(5);
      const before = yield* atRest(f.ledger);
      // Compare in parts, so a look that saves is told soon.
      for (let part = 0; part < 20; part++) {
        yield* rounds(50);
        expect(yield* sizes(f.ledger)).toEqual(before);
      }
      // The job still hears its source after all that.
      yield* f.publish(0, "late", "c1");
      yield* rounds(2);
      yield* f.received(1);
      expect(f.ordinary).toEqual(["c1"]);
    }).pipe(Effect.scoped),
  120_000,
);

// I2. Plants: take the events of the first source first; or number events by their source alone.
it.effect.prop(
  "I2 events of two sources, saved in any order and at any distance from a look, are handled once in the order they were saved",
  {
    ...draws,
    events: Arbitrary.schema(
      Schema.Array(
        Schema.Struct({ slot: Schema.Literals([0, 1]), after: Schema.Literals([0, 1, 2]) }),
      ).check(Schema.isMinLength(2), Schema.isMaxLength(5)),
    ),
  },
  ({ events, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const heads = events.map((_, i) => "c" + i);
      for (const [i, { slot, after }] of events.entries()) {
        yield* f.publish(slot, "event" + i, heads[i]!);
        for (let n = 0; n < after; n++) yield* round;
      }
      yield* rounds(2);
      yield* f.received(events.length);
      expect(f.ordinary).toEqual(heads);
      const { sends } = yield* wakeUps(f.ledger, f.to);
      expect(sends.length).toBeGreaterThan(0);
      expect(sends.length).toBeLessThanOrEqual(events.length);
      // They went out in the name of the job's starter, who hears of none of them.
      const seen = yield* f.run(f.p.find());
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.filter((one) => one.send.issuer === one.to.id)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// I19. Plant: work out a step's output when the script looks for events.
it.effect.prop(
  "I19 a script passes on every word of its steps, once and in order, while another step's output never ends, and neither a look nor a turn begins that output",
  {
    ...draws,
    words: Arbitrary.schema(
      Schema.Array(Schema.Literals([0, 1])).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
    ),
  },
  ({ words, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* talk(draw, {}, "shows");
      // The process has worked out its own output by now, and it takes no more steps.
      f.output.stuck = true;
      yield* round;
      const all = words.map((_, i) => "w" + i);
      for (const [i, slot] of words.entries()) yield* f.says(slot, all[i]!);
      yield* f.heard(all.length);
      expect(f.kept).toEqual(all);
      expect(f.output.begun).toBe(0);
    }).pipe(Effect.scoped),
  depth,
);

// I3, I13. Plants: set the watch only after a turn and not when a host opens the job; or wait a recheck before the first look.
for (const gap of ["event", "before", "after", "send"] as const)
  it.effect.prop(
    `I3 a host that stops at any gap between an event and its handling loses nothing and does nothing twice, and the next host needs no time to pass (${gap})`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, [send]);
        const value = "c" + draw.word;
        yield* still;
        // The event is saved, the wake-up is saved, the turn is saved, or its send is about to leave.
        if (gap === "send") f.controls.dispatch = 0;
        else if (gap !== "event") f.controls.hold = gap;
        yield* f.publish(0, "event", value);
        if (gap !== "event") {
          yield* TestClock.adjust(recheck);
          yield* f.paused;
          expect((yield* wakeUps(f.ledger, f.to)).mail).toHaveLength(1);
        }
        f.controls.hold = "";
        // The clock stands still, so only a look that comes at once can hear it.
        yield* f.reopen;
        yield* f.received(1);
        yield* rounds(3);
        expect(f.ordinary).toEqual([value]);
        const events = saves(yield* f.rows).filter(
          ({ state }) => state.choice?.trigger._tag === "event",
        );
        expect(events).toHaveLength(1);
        yield* f.publish(1, "next", value + "x");
        yield* rounds(2);
        yield* f.received(2);
        expect(f.ordinary).toEqual([value, value + "x"]);
      }).pipe(Effect.scoped),
    depth,
  );

// I5. Plant: make the id at random.
it.effect.prop(
  "I5 two hosts that watch one job send one message for one id, and one that is asked again sends nothing more",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* still;
      const [start] = yield* read(f.ledger, "inbox/" + f.to.name);
      const news = {
        streams: Effect.succeed(["test/news"]),
        look: Effect.succeed({ id: delivery("news") }),
      };
      const host = () =>
        commands(
          f.runner,
          { place: f.computer, project: f.project },
          [f.guest],
          f.plan.programs,
          f.root,
          Context.make(Ledger, f.ledger),
        ).scripts.watch(f.to, start!.metadata, news);
      yield* Effect.all([host(), host()], { concurrency: 2 });
      yield* rounds(4);
      yield* atRest(f.ledger);
      const { mail, sends } = yield* wakeUps(f.ledger, f.to);
      expect(mail.map((row) => row.id)).toEqual(["news"]);
      expect(sends).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

/** A job whose two steps say what they are told and whose third keeps it, run by the owner's host for a guest, under the installed guard. */
const talk = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  options: Omit<NonNullable<Parameters<typeof world>[1]>, "scripts" | "natives" | "guarded"> = {},
  /** Give it one more step: `push` needs a service of the project, and `shows` has an output that never ends once `stuck` is on. */
  more?: "push" | "shows",
) {
  const borrows = more === "push";
  const output = { stuck: false, begun: 0 };
  const kept: string[] = [];
  const text = Schema.Struct({ text: Schema.String });
  const say = text.annotate({ actions: [] });
  const teller = Program.make("teller", { ...blank, inputs: { say }, events: { said: text } });
  const keeper = Program.make("keeper", { ...blank, inputs: { keep: say } });
  const shows = Program.make("shows", {
    ...blank,
    inputs: { say },
    events: { said: text },
    outputs: { n: Schema.Int },
  });
  const f = yield* world(draw, {
    ...options,
    guarded: true,
    scripts: {
      root: "talk",
      files: {
        talk: [
          "from . use teller, keeper" + (more ? ", " + more : ""),
          "inputs first a.say",
          "teller as a",
          "teller as b",
          "keeper as k",
          ...(borrows ? ["push as p"] : []),
          ...(more === "shows" ? ["shows as s"] : []),
          "@a: said -> @k.keep { text: text }",
          "@b: said -> @k.keep { text: text }",
          ...(more === "shows" ? ["@s: said -> @k.keep { text: text }"] : []),
        ].join("\n"),
      },
    },
    natives: [
      native("teller", {
        declaration: teller,
        implementation: Program.implement(teller, {
          inputs: { say: (data) => Program.emit(teller, "said", data) },
        }),
      }),
      native("shows", {
        declaration: shows,
        implementation: Program.implement(shows, {
          inputs: { say: (data) => Program.emit(shows, "said", data) },
          outputs: () =>
            Effect.suspend(() => {
              if (!output.stuck) return Effect.succeed({ n: 1 });
              output.begun++;
              return Effect.never;
            }),
        }),
      }),
      native("keeper", {
        declaration: keeper,
        implementation: Program.implement(keeper, {
          inputs: {
            keep: ({ text }) =>
              Effect.sync(() => {
                kept.push(text);
              }),
          },
        }),
      }),
    ],
  });
  // A room of its own, which the guest may use until their grant goes.
  yield* f.add("public", f.room, f.name, "own");
  yield* f.setup(f.room);
  const grant = (type: "Write" | "Delete") =>
    Effect.orDie(Effect.asVoid(f.grant(f.room, "user", f.them, type)));
  yield* grant("Write");
  const service = () => f.start("svc", true, f.room);
  const job = yield* f.launch(
    borrows ? [{ _tag: "process", role: "changes", to: yield* service() }] : [],
    f.room,
  );
  const steps = yield* Effect.forEach([0, 1, 2], (slot) =>
    Effect.map(f.child(job.step(slot)), (step) => ({
      name: job.step(slot),
      id: step.id!,
      room: f.room,
      computer: f.computer,
    })),
  );
  yield* still;
  /** One step says a word, told by the host's owner. */
  const says = Effect.fnUntraced(function* (slot: 0 | 1, word: string) {
    const to = steps[slot]!;
    const before = yield* f.steps(to);
    expect(yield* f.tell(to, { _tag: "say", data: { text: word } })).toMatchObject({
      _tag: "accepted",
    });
    yield* f.saved(to, before + 1);
  });
  /** Let time pass until this many words are kept, and then a while, in which none may come twice. */
  const heard = Effect.fnUntraced(function* (count: number) {
    for (let tries = 0; kept.length < count && tries < 60; tries++) yield* round;
    yield* atRest(f.ledger);
  });
  return {
    ...f,
    on: job,
    kept,
    output,
    heard,
    says,
    service,
    lose: grant("Delete"),
    regain: grant("Write"),
  };
});

// I7. Plants: use the same id again after a refusal; send without reading the access first;set no watch in a life whose first step was
// refused; set none beside a timer; or leave no refusal for a wake-up that was let in and never run.
// Access goes when the event is saved, when the wake-up is, or after one of the two checks of the turn, which uses its tools after the last.
// `timer`: before the timer of the job's next turn, which the guard then skips. The host also stops in three of them: `admitted`, once the
// guard let the wake-up in and before the job saved it; `aside`, once the message is set aside; `down`, inside the turn, which then runs again.
for (const [at, check] of [
  ["event", 0],
  ["taken", 0],
  ["admitted", 0],
  ["timer", 0],
  ["turn", 1],
  ["turn", 2],
  ["aside", 1],
  ["aside", 2],
  ["down", 1],
  ["down", 2],
] as const)
  it.effect.prop(
    `I7 a job whose starter loses access between an event and its handling saves nothing while it is lost, and handles the event once when it is back (${at}${check || ""})`,
    {
      ...draws,
      times: Arbitrary.schema(Schema.Literals([1, 2])),
    },
    ({ times, ...draw }) =>
      Effect.gen(function* () {
        let lose = Effect.void;
        let hold = Effect.void;
        let admitted = Effect.void;
        let aside = Effect.void;
        let turn = false;
        let checks = 0;
        let job = "";
        const strike = Effect.suspend(() => {
          const now = lose;
          lose = Effect.void;
          return now;
        });
        const f = yield* talk(draw, {
          // The guard is asked about the wake-up: it is saved, and not taken yet.
          beforeInput: (name, id) =>
            Effect.suspend(() => {
              if (name !== job) return Effect.void;
              if (at === "timer" && turn && id.startsWith("timer:")) return strike;
              if (!id.includes("news")) return Effect.void;
              turn = true;
              return at === "taken" ? strike : Effect.void;
            }),
          afterInput: (name, id) =>
            Effect.suspend(() => (name === job && id.includes("news") ? admitted : Effect.void)),
          afterVerify: () =>
            Effect.suspend(() => {
              if (!turn || check === 0) return Effect.void;
              return Effect.andThen(
                hold,
                Effect.suspend(() => (++checks === check ? strike : Effect.void)),
              );
            }),
          afterAside: Effect.suspend(() => (at === "aside" ? aside : Effect.void)),
        });
        job = f.on.to.name;
        const words: string[] = [];
        for (let i = 0; i < times; i++) {
          turn = false;
          const reached = yield* Deferred.make<void>();
          const stop = Effect.andThen(Deferred.succeed(reached, undefined), Effect.never);
          if (at === "admitted") admitted = stop;
          if (at === "aside") aside = stop;
          if (at === "down") hold = stop;
          checks = 0;
          lose = f.lose;
          const word = "w" + i;
          words.push(word);
          yield* f.says(draw.order ? 0 : 1, word);
          if (at === "event") yield* strike;
          yield* round;
          if (at === "admitted" || at === "aside" || at === "down") {
            yield* Deferred.await(reached);
            hold = Effect.void;
            admitted = Effect.void;
            aside = Effect.void;
            yield* f.down;
            if (at === "admitted") yield* strike;
            yield* f.up;
          }
          yield* rounds(3);
          const lost = yield* atRest(f.ledger);
          yield* rounds(20);
          expect(yield* sizes(f.ledger), at).toEqual(lost);
          const told = [...f.kept];
          yield* f.regain;
          yield* f.heard(words.length);
          // Access can go after the turn's last use of it. Then the event was handled already.
          expect(f.kept, at).toEqual(words);
          if (at === "event" || at === "taken" || at === "admitted")
            expect(told, at).toEqual(words.slice(0, -1));
        }
        yield* f.says(1, "last");
        yield* f.heard([...words, "last"].length);
        expect(f.kept, at).toEqual([...words, "last"]);
      }).pipe(Effect.scoped),
    depth,
  );

// I8. Plant: leave the last watch running while the job waits for a service, and each look asks for one more turn.
for (const when of ["before", "during"] as const)
  it.effect.prop(
    `I8 a job that waits for a service it borrows gets no wake-up and saves nothing between its own checks, and handles what came meanwhile once the service is back (${when})`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const check = Duration.minutes(30);
        const f = yield* talk(draw, { wait: Duration.hours(3), recheck: check }, "push");
        yield* f.says(0, "first");
        yield* f.heard(["first"].length);
        expect(f.kept).toEqual(["first"]);
        yield* f.stop(Process.Name.make("svc"));
        if (when === "before") yield* f.says(1, "late");
        yield* round;
        yield* f.blocked(f.on.to);
        if (when === "during") yield* f.says(1, "late");
        yield* still;
        const before = yield* atRest(f.ledger);
        yield* rounds(15);
        expect(yield* sizes(f.ledger)).toEqual(before);
        const told = yield* wakeUps(f.ledger, f.on.to);
        yield* f.service();
        // Its own check finds the service, not a look of its host.
        yield* rounds(3);
        yield* atRest(f.ledger);
        expect(yield* wakeUps(f.ledger, f.on.to)).toEqual(told);
        yield* TestClock.adjust(check);
        yield* f.heard(["first", "late"].length);
        expect(f.kept).toEqual(["first", "late"]);
        const after = yield* atRest(f.ledger);
        yield* rounds(15);
        expect(yield* sizes(f.ledger)).toEqual(after);
        yield* f.says(0, "next");
        yield* f.heard(["first", "late", "next"].length);
        expect(f.kept).toEqual(["first", "late", "next"]);
      }).pipe(Effect.scoped),
    depth,
  );

const Earlier = Schema.Struct({
  writes: Schema.Struct({ script: Schema.JsonObject }),
  timers: Schema.Struct({ started: Schema.Array(Schema.JsonObject), canceled: Schema.Json }),
});
// I9. Plant: watch only a job whose last turn is saved with its id, and leave an older timer alone. Either brings the job on.
for (const closed of [true, false] as const)
  it.effect.prop(
    `I9 a job saved by the build before this one, which set a timer of ten seconds and no turn, goes on with a watch after its timer and loses nothing (${closed ? "with" : "without"} an event while it was closed)`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, [send]);
        yield* still;
        f.controls.hold = "after";
        f.controls.rewrite = (body) => {
          const { writes, timers } = Schema.decodeUnknownSync(Earlier)(body.record.msg.value);
          const { turn: _turn, ...script } = writes.script;
          const started = timers.started.map((t) => ({ ...t, at: Number(t["at"]) + pace }));
          const value = {
            ...body.record.msg.value,
            writes: { ...writes, script },
            timers: { ...timers, started },
          };
          return {
            ...body,
            record: { ...body.record, msg: { ...body.record.msg, value } },
          } as Schema.Json;
        };
        yield* f.publish(0, "event", "c1");
        yield* round;
        yield* f.paused;
        f.controls.hold = "";
        f.controls.rewrite = (body) => body as Schema.Json;
        const old = saves(yield* f.rows).at(-1)!.state;
        expect(old).toHaveProperty("timer");
        expect(old).not.toHaveProperty("turn");
        if (closed) yield* f.publish(1, "closed", "c2");
        yield* f.reopen;
        if (!closed) yield* f.publish(1, "open", "c2");
        yield* rounds(3);
        yield* f.received(2);
        expect(f.ordinary).toEqual(["c1", "c2"]);
        expect(saves(yield* f.rows).at(-1)!.state).not.toHaveProperty("timer");
        const before = yield* atRest(f.ledger);
        yield* rounds(20);
        expect(yield* sizes(f.ledger)).toEqual(before);
        yield* f.publish(0, "next", "c3");
        yield* rounds(2);
        yield* f.received(3);
        expect(f.ordinary).toEqual(["c1", "c2", "c3"]);
      }).pipe(Effect.scoped),
    depth,
  );

// I11. Plant: put the wake-up in the inbox without the pause check.
it.effect.prop(
  "I11 a job paused with events it has not handled gets no wake-up while it is paused, and after a resume it handles them all once, in order",
  {
    ...draws,
    events: Arbitrary.schema(
      Schema.Array(Schema.Literals([0, 1])).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
    ),
  },
  ({ events, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const words = events.map((_, i) => "w" + i);
      for (const [i, slot] of events.entries()) yield* f.says(slot, words[i]!);
      yield* f.hold(f.on.to, "pause");
      const before = yield* atRest(f.ledger);
      yield* rounds(10);
      expect(yield* sizes(f.ledger)).toEqual(before);
      expect((yield* wakeUps(f.ledger, f.on.to)).mail).toEqual([]);
      yield* f.hold(f.on.to, "resume");
      yield* f.heard(words.length);
      expect(f.kept).toEqual(words);
      yield* f.says(0, "next");
      yield* f.heard([...words, "next"].length);
      expect(f.kept).toEqual([...words, "next"]);
    }).pipe(Effect.scoped),
  depth,
);

// I12. Plant: leave out the read of the registration and that of the pause. Either alone holds this, and W5 the first.
for (const action of ["stop", "kill"] as const)
  it.effect.prop(
    `I12 a job that was stopped or killed gets no wake-up for an event it had not handled, and nothing is saved for it any more (${action})`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* talk(draw);
        yield* f.says(0, "late");
        expect((yield* f.act(jobOf(f.on.to, action, "end")))._tag).toBe("ending");
        const told = yield* wakeUps(f.ledger, f.on.to);
        yield* Effect.raceFirst(f.released(f.on.to.name), Effect.forever(round));
        yield* rounds(3);
        const before = yield* atRest(f.ledger);
        yield* rounds(30);
        expect(yield* sizes(f.ledger)).toEqual(before);
        // Not even a refused one.
        expect(yield* wakeUps(f.ledger, f.on.to)).toEqual(told);
        expect((yield* f.rows(f.on.to.name)).at(-1)?.type).toBe("released");
      }).pipe(Effect.scoped),
    depth,
  );

// I17. Plant: say nothing when the scripts of a waiting job no longer hold, and it waits for ever.
it.effect.prop(
  "I17 a waiting job whose scripts no longer hold ends by its next look, as by its next message",
  draws,
  (draw) =>
    Effect.gen(function* () {
      let broken = false;
      const f = yield* talk(draw, { refuses: () => (broken ? "invalid" : undefined) });
      yield* f.says(0, "one");
      yield* f.heard(1);
      broken = true;
      yield* f.says(1, "two");
      yield* atRest(f.ledger);
      expect((yield* f.rows(f.on.to.name)).at(-1)?.type).toBe("released");
      expect(f.kept).toEqual(["one"]);
    }).pipe(Effect.scoped),
  depth,
);

// I18. Plant: take `ended` for scripts that no longer hold, and a host that another person opened ends the job.
it.effect.prop(
  "I18 a waiting job stays, and nothing is saved for it, while its host may not go on reading its scripts, and it handles its events once a host may",
  draws,
  (draw) =>
    Effect.gen(function* () {
      let shut = false;
      const f = yield* talk(draw, { refuses: () => (shut ? "ended" : undefined) });
      yield* f.says(0, "one");
      yield* f.heard(1);
      yield* f.down;
      shut = true;
      yield* f.up;
      yield* f.says(1, "two");
      const before = yield* atRest(f.ledger);
      yield* rounds(20);
      expect(yield* sizes(f.ledger)).toEqual(before);
      expect((yield* wakeUps(f.ledger, f.on.to)).sends).toHaveLength(1);
      yield* f.down;
      shut = false;
      yield* f.up;
      yield* f.heard(2);
      expect(f.kept).toEqual(["one", "two"]);
    }).pipe(Effect.scoped),
  depth,
);
