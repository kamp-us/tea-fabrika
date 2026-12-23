// O10. https://github.com/kamp-us/tea-fabrika/issues/3838. A project's own host tells a process it works for that there is news.
import { expect, it } from "@effect/vitest";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program, Tool } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Deferred, Effect, Equal, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";

import { status } from "./Fabsh.test-support.ts";
import { none } from "./Given.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { build, native, root, script } from "./Pack.test-support.ts";
import { decisions } from "./RoomFlow.test-support.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { id, read } from "./Send.test-support.ts";
import { commands, evidence, isWakeUp, permitted } from "./Send.ts";
import { draws, fixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

type Draw = Parameters<typeof fixture>[0];
const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const until = <A, E, R>(look: Effect.Effect<A, E, R>, ready: (value: A) => boolean, looks = 300) =>
  Effect.gen(function* () {
    for (let left = looks; ; left--) {
      const value = yield* look;
      if (ready(value) || left === 0) return value;
      yield* TestClock.adjust(recheck);
      yield* Effect.promise(() => new Promise((next) => setImmediate(next)));
    }
  });
const nothing = Schema.Record(Schema.String, Schema.Never).annotate({ actions: [] });
const wake = { _tag: "@wake", data: {} };

/** How the step of a wake ends: well, with a refusal of its own, or cut off since its sender lost the room before it used a tool. */
const Ending = ["well", "refuses", "loses"] as const;
type Ending = (typeof Ending)[number];

/** One process in a room of its own, whose steps wait for the law. It is started and asked for work by the guest. */
const lab = Effect.fnUntraced(function* (draw: Draw) {
  /** What each step that a wake started met, in order. */
  const ran: string[] = [];
  /** Every step that a person asked for. One that ran shows that all before it are over. */
  const went: string[] = [];
  let began = 0;
  let ending: Ending = "well";
  let gate: Deferred.Deferred<void> | undefined;
  const pause = Effect.suspend(() => (gate ? Deferred.await(gate) : Effect.void));
  const look = Tool.make("look", {
    parameters: Schema.Int,
    success: Schema.Void,
    execute: () => Effect.void,
  });
  const declaration = Program.make("writer", {
    args: {},
    inputs: { go: nothing, "@wake": nothing },
    events: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      go: () =>
        Effect.gen(function* () {
          began++;
          yield* pause;
          went.push((yield* Program.Step).id);
        }),
      "@wake": () =>
        Effect.gen(function* () {
          ran.push((yield* Program.Step).id);
          yield* pause;
          if (ending === "refuses") return yield* new Program.Refused({ reason: "denied" });
          yield* look(1);
        }),
    },
  });
  const pack = yield* build([
    native("writer", { declaration, implementation }),
    // A pack is prepared by a script, and this one is never run.
    script("task", "from . use writer\nwriter as one"),
  ]);
  const early = yield* fixture(draw);
  for (const change of pack.changes) yield* early.change(change);
  const plan = yield* Script.prepare(pack, root, "task").pipe(
    Effect.provideService(Tree, yield* early.browser()),
  );
  const f = yield* fixture(draw, [...plan.programs, shared.program]);
  for (const change of pack.changes) yield* f.change(change);
  yield* f.add("public", f.room, f.name, "own");
  yield* f.setup(f.room);
  const grant = (type: "Write" | "Delete") =>
    Effect.forEach(["reader", "user"], (relation) => f.grant(f.room, relation, f.them, type));
  yield* grant("Write");
  const senders = [f.guest] as const;
  const raw = Context.make(Ledger, f.ledger);
  const { runner } = yield* stamped(raw, senders);
  const place = { project: f.project, place: f.computer };
  const owner = id();
  const rooms = roomHost(
    { build: undefined, computer: place, programs: plan.programs, versions: plan.versions },
    runner,
    owner,
    raw,
  );
  const p = commands(runner, place, senders, rooms.programs, owner, raw, rooms);
  const { sendDoor, tree } = yield* f.bind(senders);
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideService(SendDoor, sendDoor));
  yield* rooms
    .recover(p.sendFrom, p.scripts, { ...none, installer: Context.make(Tree, tree) })
    .pipe(
      Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
      Effect.provideService(RemoteLedger, runner),
    );
  const prompt = yield* run(
    p
      .fabsh({
        packs: new Map([["sample", pack]]),
        script: () => Effect.succeed(plan.declaration),
      })
      .prompt(f.path),
  ).pipe(Effect.provideService(Tree, tree));
  const type = (line: string) => run(prompt.line(line)).pipe(Effect.provideService(Tree, tree));
  status(yield* type("from /packs/sample use writer"), "local");
  status(yield* type("writer as job"), "accepted");
  const { result } = Schema.decodeUnknownSync(
    Schema.Struct({
      result: Schema.TaggedStruct("started", { to: ProcessLedger.Addressed.fields.to }),
    }),
  )((yield* decisions(f.ledger, 1))[0]);
  const { to } = result;
  // A program that takes the start message gets one from the person who starts it.
  yield* until(
    Effect.sync(() => ran.length),
    (count) => count > 0,
  );
  const [program, version] = [...plan.versions].find(
    ([one]) => Program.binding(one).name === root + "/writer",
  )!;
  const submit = Effect.fnUntraced(function* (local: string, message: Schema.Json) {
    const answer = yield* run(p.submit(to, delivery(local), message));
    if (answer._tag !== "accepted") return yield* Effect.die(answer);
    return answer.entry;
  });
  const go = { _tag: "go", data: {} };
  const request = delivery(yield* submit("ask", go));
  const over = (entry: string) =>
    until(
      Effect.sync(() => went.includes(entry)),
      (is) => is,
    );
  yield* over(request);
  /** The host tells the process of news, in the name of whoever sent this request. */
  const wakes = p
    .wake(Program.binding(program).name, version, request, go)
    .pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
  const sends = Effect.map(read(f.ledger), (rows) =>
    rows.filter(
      ({ body }) =>
        Schema.decodeUnknownSync(Schema.Struct({ send: ProcessLedger.Addressed.fields.send }))(body)
          .send.issuer === to.id,
    ),
  );
  const refused = Effect.map(read(f.ledger, "os/refusals"), (rows) => rows.length);
  /** Every step of the process waits from now on, until what comes back has run. */
  const holds = Effect.sync(() => {
    const now = Deferred.makeUnsafe<void>();
    gate = now;
    return Effect.suspend(() => {
      gate = undefined;
      return Deferred.succeed(now, undefined);
    });
  });
  return {
    ...f,
    to,
    ran,
    submit,
    go,
    wakes,
    sends,
    refused,
    holds,
    grant,
    /** The process is in a step that waits, so it takes no other message. */
    busy: Effect.fnUntraced(function* (local: string) {
      const before = began;
      yield* submit(local, go);
      yield* until(
        Effect.sync(() => began),
        (now) => now > before,
      );
    }),
    over,
    /** The process has ended and given its name up, by the row that the runner writes then. */
    gone: runner.append(ProcessLedger.streamOf(to.name), EntryId.make("released:" + to.id), {
      type: "released",
      body: { _tag: "released", process: to.name, id: to.id },
    }),
    ends: (how: Ending) => {
      ending = how;
    },
  };
});

const round = Arbitrary.all({
  /** How often the host asks while the last wake is under way. */
  again: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))),
  /** Where the wake ends: its step runs to an end of some kind, or the sender loses the room before the process takes it. */
  how: Arbitrary.schema(Schema.Literals([...Ending, "not taken"])),
});

// Plants: use the same id again; go on only after a refused one; say it again while the last one is under way; keep what a gone process is told.
it.effect.prop(
  "O10 however often a host wakes its process, one wake is under way at a time, the next one goes through however the last one ended, and nothing is kept for a process that is gone",
  { ...draws, rounds: Arbitrary.array(round, { minLength: 2, maxLength: 4 }) },
  ({ rounds, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      let count = 0;
      for (const [k, { again, how }] of rounds.entries()) {
        const [ran, refused] = [f.ran.length, yield* f.refused];
        f.ends(how === "not taken" ? "well" : how);
        const goes = yield* f.holds;
        if (how === "not taken") yield* f.busy("busy" + k);
        yield* f.wakes;
        count++;
        if (how !== "not taken")
          yield* until(
            Effect.sync(() => f.ran.length),
            (now) => now > ran,
          );
        for (let n = 0; n < again; n++) yield* f.wakes;
        expect(yield* f.sends, "one under way").toHaveLength(count);
        const loses = how === "not taken" || how === "loses";
        if (loses) yield* f.grant("Delete");
        yield* goes;
        if (how === "not taken") {
          expect(yield* until(f.refused, (now) => now > refused)).toBe(refused + 1);
          expect(f.ran).toHaveLength(ran);
        }
        // Nobody can be told without the room, and trying keeps nothing.
        if (loses) {
          expect((yield* Effect.flip(f.wakes)).reason).toBe("denied");
          yield* f.grant("Write");
        }
        const settled = yield* f.submit("after" + k, f.go);
        yield* f.over(settled);
      }
      expect(yield* f.sends).toHaveLength(count);
      yield* f.gone;
      expect((yield* Effect.flip(f.wakes)).reason).toBe("denied");
      expect(yield* f.sends).toHaveLength(count);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 6, full: 25 }) } },
);

// Plants: judge a wake by its shape alone; do not know the form with empty data.
it.effect.prop(
  "O10 a message of that shape from anybody else is their own message: it needs their access and they may read what became of it, while nobody may read of the host's",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const goes = yield* f.holds;
      yield* f.busy("busy");
      const theirs = yield* f.submit("theirs", wake);
      yield* f.wakes;
      const [ran, refused] = [f.ran.length, yield* f.refused];
      yield* f.grant("Delete");
      yield* goes;
      expect(yield* until(f.refused, (now) => now > refused + 1)).toBe(refused + 2);
      expect(f.ran).toHaveLength(ran);
      const rows = yield* read(f.ledger);
      const seen = yield* f.ledger.transaction((tx) =>
        rows.flatMap((row) => {
          const record = evidence(tx, row);
          const { saved, message } = record;
          if (saved.to.id !== f.to.id || saved.decision._tag !== "accepted") return [];
          if (!Equal.equals(message, wake)) return [];
          return [
            {
              isTheirs: saved.decision.entry === theirs || saved.send.issuer !== f.to.id,
              wakes: isWakeUp(record),
              isShown: permitted(tx, record, saved.requester),
            },
          ];
        }),
      );
      expect(seen.filter(({ isTheirs }) => !isTheirs)).toEqual([
        { isTheirs: false, wakes: true, isShown: false },
      ]);
      // The start message is the person's too.
      for (const one of seen.filter(({ isTheirs }) => isTheirs))
        expect(one).toEqual({ isTheirs: true, wakes: false, isShown: true });
      expect(seen.length).toBeGreaterThan(1);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 4, full: 10 }) } },
);
