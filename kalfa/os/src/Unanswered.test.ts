// A start that left this computer keeps a state above the prompt until the project answers it.
import { stripVTControlCharacters } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { EntryId, Ledger, Position } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Arbitrary, Deferred, Duration, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { setup as people } from "./JobRows.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { decide, Input } from "./programs/Flow.ts";
import { type ConnectionFailed, failed } from "./ProjectFile.ts";
import { decisions } from "./RoomFlow.test-support.ts";
import { send } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { keyOf } from "./Send.ts";
import { slowBy, still } from "./Still.test-support.ts";
import { enter, key, screen, type } from "./Terminal.test-support.ts";
import { depth, draws as base } from "./Tree.test-support.ts";
import { type Session, waitingLab, words } from "./Waiting.test-support.ts";

/** Each run opens a project, a laptop and its prompts. */
const slow = {
  // Few tries for a smaller input: a failed law prints its case before its time is up.
  arbitrary: { ...depth.arbitrary, maxShrinks: 4 },
  timeout: 120_000,
};
/** A hash or a signature may come later than all other work, as on a slow machine. */
const draws = { ...base, late: Arbitrary.schema(Schema.Literals([0, 3])) };
const sending = "sending";
const answer = "sent, waiting for an answer";
const connection = "sent, waiting for connection · no need to type it again";
/** The states one frame shows above the prompt, each with its typed line. */
const statesIn = (frame: string) =>
  stripVTControlCharacters(frame)
    .split(/\r?\n/u)
    .flatMap((line) => {
      const found = /^\r?(sending|sent, waiting[^·]*(?:· no need to type it again)?) · (.*)$/u.exec(
        line.trim(),
      );
      return found ? [found[1]!.trim() + " · " + found[2]!] : [];
    });
const running = (frames: readonly string[], name = "t7") =>
  frames.join("").split(new RegExp(name + " +·  running", "u")).length - 1;
const started = (frames: readonly string[], name = "t7") =>
  frames.join("").split(new RegExp("·  " + name + " started\\s", "u")).length - 1;
type Shown = Effect.Success<ReturnType<typeof screen>>;
/** What the prompt shows now: its last frame has every row above it. */
const states = ({ output }: Shown) => statesIn(output.at(-1)!);
/** The clock moves only when all work at this time is done, so a slow machine changes nothing. */
const pass = (time: number) =>
  still.pipe(Effect.andThen(TestClock.adjust(time)), Effect.andThen(still));
/** Fails with a name when it did not come, so a missing word is a failure and not a wait. */
const until = (what: string, done: () => boolean) =>
  Effect.map(still, () => {
    if (!done()) expect.fail("never " + what);
  });
/** Lets time go on, a second at a time, as a connection that is back needs. */
const inTime = (what: string, done: () => boolean) =>
  Effect.gen(function* () {
    for (let i = 0; i < 30; i++) {
      if (done()) return;
      yield* pass(1000);
    }
    expect.fail("never " + what);
  });

/** The save of a message that a job takes. The first one is what `running` is made of. */
const isTake = Schema.is(
  Schema.Struct({ record: Schema.Struct({ msg: Schema.TaggedStruct("input", {}) }) }),
);
type Gates = {
  flow: Effect.Effect<void>;
  init: Effect.Effect<void>;
  take: Effect.Effect<void>;
};
/** A laptop whose receiver runs, as `kalfa up` does, and a project whose room and jobs can be held back. */
const world = Effect.fnUntraced(function* (
  draw: Parameters<typeof waitingLab>[0] & { late: number },
  wakes = true,
) {
  yield* slowBy(draw.late);
  const gates: Gates = { flow: Effect.void, init: Effect.void, take: Effect.void };
  const taken = yield* Deferred.make<void>();
  const program = Program.make("/bin/flow").pipe(
    Program.inputs(Input, function* (input) {
      yield* Effect.suspend(() => gates.flow);
      yield* decide(input);
    }),
  );
  const w = yield* waitingLab(draw, {
    init: Effect.suspend(() => gates.init),
    flow: { version: version(7), program } as never,
    wakes,
    ledger: (own) =>
      Ledger.of({
        ...own,
        append: (stream, id, entry, options) => {
          const save = own.append(stream, id, entry, options);
          return stream.startsWith("journal/steps/") && isTake(entry.body)
            ? Effect.suspend(() => gates.take).pipe(
                Effect.andThen(save),
                Effect.tap(() => Deferred.succeed(taken, undefined)),
              )
            : save;
        },
      }),
  });
  const { net } = w;
  net.loses = () => net.down;
  let closed = yield* Deferred.make<never, ConnectionFailed>();
  const cut = Effect.suspend(() => {
    net.down = true;
    return Deferred.fail(closed, failed("temporary")());
  });
  const connect = Effect.fnUntraced(function* (s: Session) {
    net.down = false;
    closed = yield* Deferred.make<never, ConnectionFailed>();
    const link = { ...s.link, serve: Deferred.await(closed) };
    yield* s.calls
      .serve(link, Duration.seconds(1), () => Effect.void)
      .pipe(Effect.ignore, Effect.scoped, Effect.forkScoped);
    yield* still;
  });
  const tab = Effect.fnUntraced(function* (s: Session, typing = true, path = w.path) {
    const shown = yield* screen({ run: s.run as never }, s.shell, path, true, 24);
    if (typing) {
      const asked = net.asked.length;
      yield* shown.send(type(w.use), enter);
      yield* until("imported", () =>
        net.asked.slice(asked).some((op) => op._tag === "prepare" && op.line.source === w.use),
      );
      yield* still;
    }
    return shown;
  });
  const s = yield* w.open();
  yield* connect(s);
  const mine = (op: (typeof net.asked)[number]) =>
    op._tag === "prepare" && op.line.source === w.launch;
  return { ...w, gates, taken: Deferred.await(taken), cut, connect, tab, s, mine };
});
const alone = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));
const gate = Effect.map(Deferred.make<void>(), (door) => ({
  wait: Deferred.await(door),
  open: Effect.andThen(Deferred.succeed(door, undefined), still),
}));
/** From the first state on, every frame has the state or the answer, and never both. A job that has begun nothing yet is answered too. */
const oneOf = (output: readonly string[], line: string, name = "t7") => {
  let seen = false;
  let answered = false;
  for (const frame of output) {
    const shown = statesIn(frame).filter((state) => state.endsWith(" · " + line));
    if (running([frame], name) || started([frame], name)) answered = true;
    if (shown.length) seen = true;
    if (seen) expect(shown.length + Number(answered), stripVTControlCharacters(frame)).toBe(1);
  }
  return seen;
};

const points = [
  "before prepare leaves",
  "the answer to prepare is lost",
  "the send is saved and commit has not left",
  "commit arrived and its reply is lost",
  "the receipt is here and the room has not decided",
  "the room decided and the first step has not begun",
  "running is saved and its row is lost",
  "the project said started and running is lost",
] as const;
// Plants: show nothing on `accepted`; treat a receipt as the answer; forget the send when the connection is lost;
// say `started` for any start once the connection is lost; ignore that the project said `started`.
it.effect.prop(
  "U1 property: wherever the project goes away between Enter and its answer, the line has one state until the answer, and then the answer alone and one start",
  draws,
  (draw) =>
    Effect.forEach(
      points,
      (point) =>
        alone(
          Effect.gen(function* () {
            const at = points.indexOf(point);
            // A job without first work of its own is started and has not begun.
            const w = yield* world(draw, at !== 5);
            const { net, gates } = w;
            const shown = yield* w.tab(w.s);
            const door = yield* gate;
            if (at === 4) gates.flow = door.wait;
            if (at === 7) gates.take = door.wait;
            let committed = false;
            let met = false;
            let told = false;
            const once = (when: boolean, first: Effect.Effect<unknown, unknown> = Effect.void) =>
              Effect.suspend(() => {
                if (!when || met) return Effect.void;
                met = true;
                return Effect.andThen(first, w.cut);
              });
            const decided = decisions(w.f.ledger, 1);
            net.before = (op) => {
              if (at === 0) return once(w.mine(op));
              if (at === 2) return once(op._tag === "commit");
              const first = committed && op._tag === "followJobs";
              if (at === 4) return once(first);
              if (at === 5) return once(first, decided);
              if (at === 6 && first) return Effect.andThen(decided, w.taken);
              if (at === 7 && first) return decided;
              return Effect.void;
            };
            net.after = (op) => {
              if (at === 1) return once(w.mine(op));
              if (at === 3) return once(op._tag === "commit");
              if (op._tag === "commit") committed = true;
              return Effect.void;
            };
            net.alters = (reply) => {
              if (!committed || reply._tag !== "jobRows") return reply;
              // The project tells the row, and only the way back loses it.
              if (at >= 6 && reply.reply.rows.length) net.down = true;
              if (!net.down && reply.reply.started?.length) told = true;
              return reply;
            };
            yield* shown.send(type(w.launch), enter);
            // The last points come with the prompt's second look for rows.
            yield* still;
            if (at === 7) {
              expect(told, point).toBe(true);
              yield* door.open;
            }
            yield* pass(500);
            yield* until("cut " + point, () => net.down);
            if (at >= 6) yield* w.cut;
            yield* still;
            expect(told, point).toBe(at === 7);
            const waits = at < 2;
            const state = waits || told ? [] : [connection + " · " + w.launch];
            yield* pass(400);
            expect(states(shown)).toEqual([]);
            if (waits) expect(shown.log.join("\n")).toContain(words.connection("r1"));
            for (const time of [1100, 58_000]) {
              yield* pass(time);
              expect(states(shown), point).toEqual(state);
              expect(started(shown.output), point).toBe(Number(told));
              expect(shown.output.at(-1)).not.toContain(" pending");
            }
            net.alters = (reply) => reply;
            yield* door.open;
            yield* w.connect(w.s);
            if (at === 5) expect(yield* w.s.exec("@t7 pause")).toMatchObject({ _tag: "accepted" });
            yield* inTime("answered", () => running(shown.output) > 0);
            yield* pass(30_000);
            expect(running(shown.output)).toBe(1);
            expect(states(shown)).toEqual([]);
            expect(oneOf(shown.output, w.launch) || waits || told).toBe(true);
            if (told) {
              expect(started(shown.output)).toBe(1);
              expect(shown.output.flatMap(statesIn)).toEqual([]);
            }
            expect(w.f.starts).toEqual([draw.id]);
            expect(yield* read(w.f.ledger, "os/steps")).toHaveLength(1);
          }),
        ),
      { discard: true },
    ),
  slow,
);

const early = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999 }));
// Plant: a delay of 0.
it.effect.prop(
  "U2 property: an answer that comes before the delay leaves no state in any frame",
  { ...draws, time: Arbitrary.schema(early) },
  ({ time, ...draw }) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const door = yield* gate;
        const shown = yield* w.tab(w.s);
        if (draw.order) w.gates.flow = door.wait;
        else w.gates.init = door.wait;
        yield* shown.send(type(w.launch), enter, type("# before"), enter);
        yield* until("sent", () => w.net.asked.some((op) => op._tag === "commit"));
        yield* pass(time);
        yield* door.open;
        yield* until("began", () => w.f.starts.length > 0);
        yield* still;
        yield* shown.wake();
        yield* until("answered", () => running(shown.output) > 0);
        yield* shown.send(type("# after"), enter);
        yield* pass(5000);
        expect(shown.output.flatMap(statesIn)).toEqual([]);
        // The delay is what kept it away: the next one that is late does show.
        const late = yield* gate;
        w.gates.flow = late.wait;
        yield* shown.send(type(`ci --ticket ${draw.id + 1} as t8`), enter);
        yield* still;
        yield* pass(1000);
        expect(states(shown)).toEqual([answer + ` · ci --ticket ${draw.id + 1} as t8`]);
        yield* late.open;
      }),
    ),
  slow,
);

const late = Schema.Int.check(Schema.isBetween({ minimum: 1000, maximum: 9000 }));
// Plant: drop the state in an event of its own, or paint the row first.
it.effect.prop(
  "U3 property: from the delay on every frame has the state or the answer, with other rows around the answer in one reply",
  { ...draws, time: Arbitrary.schema(late) },
  ({ time, ...draw }) =>
    Effect.forEach(
      // An answer at the very moment the state would first show, and one at any later time.
      [1000, time],
      (time) =>
        alone(
          Effect.gen(function* () {
            const w = yield* world(draw);
            const shown = yield* w.tab(w.s);
            yield* shown.send(type(`ci --ticket ${draw.id + 1} as t6`), enter);
            yield* inTime("ran", () => running(shown.output, "t6") > 0);
            const door = yield* gate;
            w.gates.init = door.wait;
            // The prompt hears of nothing in between, so one reply has all the rows.
            let held = false;
            const free = yield* gate;
            w.net.before = (op) => (held && op._tag === "followJobs" ? free.wait : Effect.void);
            yield* shown.send(type(w.launch), enter);
            yield* until("sent", () => w.net.asked.some((op) => op._tag === "commit"));
            yield* still;
            yield* pass(time - 1);
            held = true;
            const note = Effect.gen(function* () {
              const before = w.f.inputs.length;
              expect(yield* w.s.exec("@t6 check --commit note")).toMatchObject({
                _tag: "accepted",
              });
              yield* until("noted", () => w.f.inputs.length > before);
            });
            yield* note;
            const began = w.f.starts.length;
            yield* door.open;
            yield* until("began", () => w.f.starts.length >= began);
            yield* still;
            yield* note;
            yield* shown.wake();
            yield* still;
            if (draw.order) {
              yield* free.open;
              yield* pass(1);
            } else {
              yield* TestClock.adjust(1);
              yield* free.open;
            }
            yield* inTime("answered", () => running(shown.output) > 0);
            yield* pass(15_000);
            const seen = oneOf(shown.output, w.launch);
            // At the very moment the answer may be the first of the two.
            if (time > 1000) expect(seen).toBe(true);
            expect(states(shown)).toEqual([]);
            const rows = shown.log.flatMap(
              (line) => /(t[67]) +·  (.*?)\s*$/u.exec(line)?.slice(1) ?? [],
            );
            const last = rows.lastIndexOf("t7");
            expect(rows.slice(last - 2, last + 4)).toEqual([
              "t6",
              "noted",
              "t7",
              "running",
              "t6",
              "noted",
            ]);
          }),
        ),
      { discard: true },
    ),
  slow,
);

// Plant: leave the marker as it was.
it.effect.prop(
  "U4 property: a start whose reply was lost never says pending beside the prompt, and nothing stays after its answer",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const door = yield* gate;
        w.gates.init = door.wait;
        const shown = yield* w.tab(w.s);
        w.net.loses = (op) => op._tag === "commit";
        yield* shown.send(type(w.launch), enter);
        for (let i = 0; i < 4; i++) yield* pass(1000);
        // The receiver sends it again and loses that reply too, which ends its connection.
        expect(states(shown)).toEqual([connection + " · " + w.launch]);
        w.net.loses = () => false;
        yield* door.open;
        yield* inTime("answered", () => running(shown.output) > 0);
        for (let look = 0; look < 10; look++) yield* pass(10_000);
        yield* shown.send(type("next"));
        yield* still;
        expect(states(shown)).toEqual([]);
        expect(shown.output.at(-1)).toContain("next");
        expect(shown.output.filter((frame) => frame.includes(" pending"))).toEqual([]);
        // The project is not asked again about a start that it answered.
        const asked = w.net.asked.flatMap((op) => (op._tag === "followJobs" ? [op.open] : []));
        expect(asked.at(-1)).toEqual([]);
      }),
    ),
  slow,
);

// Plants: leave out `refused`; tell every prompt of it; tell nobody.
it.effect.prop(
  "U5 property: a start refused after it left says why once, in a private line, and its state goes",
  draws,
  (draw) =>
    Effect.forEach(
      ["room", "denied", "NoProcess"] as const,
      (who) =>
        alone(
          Effect.gen(function* () {
            const w = yield* world(draw);
            const shown = yield* w.tab(w.s);
            const door = yield* gate;
            if (who === "room") {
              yield* shown.send(type(`ci --ticket ${draw.id + 1} as t7`), enter);
              yield* inTime("ran", () => running(shown.output) > 0);
              w.gates.flow = door.wait;
            } else w.net.loses = (op) => op._tag === "commit";
            // The room must be asked again and again, so the project does not hear the line before it refuses it.
            const lost =
              who === "room" ? undefined : ({ _tag: "failed", reason: "unavailable" } as const);
            w.net.says = (op) => (op._tag === "commit" ? lost : undefined);
            yield* shown.send(type(w.launch), enter);
            yield* pass(2000);
            expect(states(shown)).toHaveLength(1);
            w.net.loses = () => false;
            if (who !== "room")
              w.net.says = (op) =>
                op._tag === "commit" ? { _tag: "refused", reason: who } : undefined;
            yield* door.open;
            yield* w.cut;
            w.net.loses = () => false;
            yield* w.connect(w.s);
            const why = {
              room: "the name is taken.",
              denied: "you cannot use this room.",
              NoProcess: "the project could not accept this line.",
            }[who];
            const said = () =>
              shown.log.filter((line) => /to you +·  t7 not started · /u.test(line));
            yield* inTime("refused", () => said().length > 0);
            yield* pass(30_000);
            expect(said()).toHaveLength(1);
            expect(said()[0]).toContain("t7 not started · " + why);
            expect(states(shown)).toEqual([]);
            // It was told, so a prompt opened later does not hear of it.
            const later = yield* w.tab(w.s, false);
            yield* pass(3000);
            expect(later.log.join("\n")).not.toContain("not started");
            expect(states(later)).toEqual([]);
          }),
        ),
      { discard: true },
    ),
  slow,
);

// Plants: key the states by the typed text; forget the send when the first prompt hears.
it.effect.prop(
  "U6 property: two equal lines have a state each in every prompt of the asker, also in one opened later, and one answer takes one away in each",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const line = `ci --ticket ${draw.id}`;
        const first = yield* gate;
        const second = yield* gate;
        const doors = [first.wait, second.wait];
        w.gates.init = Effect.suspend(() => doors.shift() ?? Effect.void);
        const a = yield* w.tab(w.s);
        const b = yield* w.tab(w.s, false);
        const elsewhere = yield* w.tab(w.s, false, "/public/kit");
        const both = [answer + " · " + line, answer + " · " + line];
        const sent = () => w.net.asked.filter((op) => op._tag === "commit").length;
        yield* a.send(type(line), enter);
        yield* until("sent one", () => sent() === 1);
        yield* pass(2000);
        expect(states(a)).toEqual([both[0]]);
        // The same line again takes nothing away from the first.
        yield* a.send(type(line), enter);
        yield* until("sent both", () => sent() === 2);
        yield* still;
        expect(states(a)).toEqual([both[0]]);
        yield* pass(2000);
        expect(states(a)).toEqual(both);
        // A prompt with nothing of its own open looks as often as it does for a launch that waits.
        yield* pass(10_000);
        for (const prompt of [a, b]) expect(states(prompt)).toEqual(both);
        expect(states(elsewhere)).toEqual([]);
        // A further line takes nothing away from the ones before it.
        yield* a.send(type("# another"), enter);
        yield* still;
        expect(states(a)).toEqual(both);
        yield* b.end;
        const c = yield* w.tab(w.s, false);
        yield* pass(1000);
        expect(states(c)).toEqual(both);
        yield* first.open;
        yield* a.wake();
        yield* until("a heard one", () => running(a.output, "ci") === 1);
        expect(states(a)).toEqual([both[0]]);
        // The other prompt has not read the row yet, so its own copy keeps both.
        yield* pass(1000);
        const heard = running(c.output, "ci");
        expect(states(c)).toHaveLength(2 - heard);
        yield* c.wake();
        yield* until("c heard one", () => running(c.output, "ci") === 1);
        expect(states(c)).toEqual([both[0]]);
        yield* second.open;
        for (const prompt of [a, c]) {
          yield* prompt.wake();
          yield* until("heard both", () => running(prompt.output, "ci") === 2);
        }
        yield* pass(15_000);
        for (const prompt of [a, c]) expect(states(prompt)).toEqual([]);
        expect(yield* read(w.f.ledger, "os/steps")).toHaveLength(2);
      }),
    ),
  slow,
);

// Plants: skip the look at who asked; name the start in every row; send the new fields to a computer that did not ask.
it.effect.prop(
  "U7 property: `open` brings back only the asker's own starts that they may see, and a computer that does not send it gets the reply it knows",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* people(draw, [send]);
      const [ran, silent, theirs, hidden, quiet] = [
        yield* f.launch("two"),
        yield* f.native("silent"),
        yield* f.launch("three"),
        yield* f.native("hidden"),
        yield* f.native("quiet"),
      ];
      yield* f.save(ran.to);
      yield* f.save(silent);
      yield* f.save(theirs.to, [f.host]);
      yield* f.save(quiet, [f.host]);
      yield* ran.publish(0, "mine", "a");
      yield* theirs.publish(0, "theirs", "b");
      const refuse = Effect.fnUntraced(function* (senders: Parameters<typeof f.save>[1] & {}) {
        const [row] = yield* read(f.ledger, "os/steps");
        const { to } = row!.body as { to: Schema.JsonObject };
        const local = Program.DeliveryId.make(crypto.randomUUID());
        const saved = { issuer: Process.Id.make(crypto.randomUUID()), local };
        const { runner } = yield* f.install(senders);
        const result = { _tag: "refused", reason: draw.order ? "occupied" : "invalid" };
        const body = { to, send: saved, entry: EntryId.make(local), senders, result };
        yield* runner.append("os/steps", keyOf(saved), { type: "decision", body });
        return keyOf(saved);
      });
      const own = yield* refuse([f.guest]);
      const other = yield* refuse([f.host]);
      const rows = yield* read(f.ledger, "os/steps");
      const keyFor = ({ id }: { id: string }) =>
        rows.find(({ body }) => JSON.stringify(body).includes(id))!.id;
      const open = rows.map(({ id }) => id);
      // Without the right to see the job, asking for its start by name says nothing.
      const blind = yield* (yield* f.reader()).ask({ history: true, open });
      expect(blind.started).toEqual([]);
      expect(JSON.stringify(blind)).not.toContain(keyFor(silent));
      yield* f.grant("secret", "reader");
      const guest = yield* f.reader();
      const reply = yield* guest.ask({ history: true, open });
      const sends = (starter: boolean) =>
        new Set(
          reply.rows
            .filter((r) => (r.job.starter === f.guest.actsFor) === starter)
            .map((r) => r.job.send),
        );
      expect(sends(true)).toEqual(new Set([keyFor(ran.to)]));
      expect(sends(false)).toEqual(new Set([undefined]));
      expect(reply.refused).toEqual([{ send: own, reason: draw.order ? "occupied" : "invalid" }]);
      expect(reply.started).toEqual([keyFor(silent)]);
      expect(JSON.stringify(reply)).not.toContain(other);
      expect(JSON.stringify(reply)).not.toContain(hidden.id);
      const known = yield* guest.ask({ history: true, open: [] });
      expect(known).toMatchObject({ refused: [], started: [] });
      const older = yield* guest.ask({ history: true });
      expect(Object.keys(older).sort()).toEqual(["after", "more", "rows"]);
      expect(older.rows.length).toBe(reply.rows.length);
      expect(older.rows.filter(({ job }) => "send" in job)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: say `connection` from the start; say `sent` before the send is saved.
it.effect.prop(
  "U8 property: on a dead connection that nobody closed the state says only what this computer knows",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const shown = yield* w.tab(w.s);
        const stuck = draw.order ? "commit" : "prepare";
        // Nothing comes back, and the request gives up after its own limit.
        w.net.before = (op) =>
          op._tag === stuck ? Effect.andThen(Effect.sleep("10 seconds"), w.cut) : Effect.void;
        yield* shown.send(type(w.launch), enter);
        yield* still;
        yield* pass(999);
        expect(states(shown)).toEqual([]);
        yield* pass(1);
        yield* pass(1000);
        const first = (draw.order ? answer : sending) + " · " + w.launch;
        expect(states(shown)).toEqual([first]);
        yield* pass(7000);
        expect(states(shown)).toEqual([first]);
        yield* pass(3000);
        expect(states(shown)).toEqual(draw.order ? [connection + " · " + w.launch] : []);
        expect(shown.log.join("\n").includes(words.connection("r1"))).toBe(!draw.order);
        const seen = new Set(shown.output.flatMap(statesIn));
        expect(seen.has(sending + " · " + w.launch)).toBe(!draw.order || seen.size > 2);
        yield* pass(60_000);
        expect(states(shown)).toEqual(draw.order ? [connection + " · " + w.launch] : []);
      }),
    ),
  slow,
);

// Plants: wait for a row that a job with nothing to tell never has; say `started` before the delay.
it.effect.prop(
  "U11 property: a job that starts and has nothing to tell ends the state with one private line, and a quick one says it in place of the state",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw, false);
        const shown = yield* w.tab(w.s);
        const door = yield* gate;
        w.gates.flow = door.wait;
        yield* shown.send(type(w.launch), enter);
        yield* pass(3000);
        expect(states(shown)).toEqual([answer + " · " + w.launch]);
        yield* door.open;
        const said = (name = "t7") =>
          shown.log.filter((line) =>
            new RegExp("to you +·  " + name + " started\\s*$", "u").test(line),
          );
        yield* inTime("told", () => said().length > 0);
        for (let look = 0; look < 5; look++) yield* pass(10_000);
        expect(said()).toHaveLength(1);
        expect(states(shown)).toEqual([]);
        // Its first work is still told, as it always was.
        expect(yield* w.s.exec("@t7 pause")).toMatchObject({ _tag: "accepted" });
        yield* inTime("ran", () => running(shown.output) > 0);
        const from = shown.output.length;
        yield* shown.send(type(`ci --ticket ${draw.id + 1} as t8`), enter);
        yield* still;
        yield* pass(999);
        expect(said("t8")).toEqual([]);
        yield* pass(1);
        expect(said("t8")).toHaveLength(1);
        yield* pass(10_000);
        expect(said("t8")).toHaveLength(1);
        expect(shown.output.slice(from).flatMap(statesIn)).toEqual([]);
      }),
    ),
  slow,
);

// Plant: keep the open starts in the prompt's memory alone.
it.effect.prop(
  "U12 property: a start with no receipt keeps its state when the receiver starts again, in the prompt opened after it",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const door = yield* gate;
        w.gates.init = door.wait;
        const shown = yield* w.tab(w.s);
        const { pin } = yield* (yield* w.s.prompt()).display;
        w.net.after = (op) => (op._tag === "commit" ? w.cut : Effect.void);
        yield* shown.send(type(w.launch), enter);
        yield* until("cut", () => w.net.down);
        yield* still;
        w.net.after = () => Effect.void;
        yield* shown.send(key("d", "d", true));
        yield* still;
        yield* w.s.close;
        // The person's own agent on this computer keeps its own list.
        const helper = yield* w.open(true);
        yield* w.connect(helper);
        const prompt = Process.Id.make(crypto.randomUUID());
        expect(yield* helper.remote.requests.lines(w.path, pin, prompt)).toEqual([]);
        yield* w.cut;
        yield* still;
        yield* helper.close;
        const again = yield* w.open();
        yield* w.connect(again);
        const next = yield* w.tab(again, false);
        yield* pass(2000);
        expect(states(next)).toEqual([answer + " · " + w.launch]);
        yield* door.open;
        yield* inTime("answered", () => running(next.output) > 0);
        oneOf(next.output, w.launch);
        yield* pass(15_000);
        expect(states(next)).toEqual([]);
        expect(yield* read(w.f.ledger, "os/steps")).toHaveLength(1);
      }),
    ),
  slow,
);

// Plants: throw away what a read hands out beside the start.
it.effect.prop(
  "U16 property: a launch that waited and is refused while another start is on its way still says why, in the one prompt that is left",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const a = yield* w.tab(w.s);
        const b = yield* w.tab(w.s);
        yield* w.cut;
        yield* still;
        yield* a.send(type(w.launch), enter);
        yield* until("waited", () => a.log.join("\n").includes(words.connection("r1")));
        yield* a.send(key("d", "d", true));
        yield* pass(10_000);
        expect(b.log.join("\n")).toContain(words.connection("r1"));
        // The project cannot say yet, and refuses it only once the other start has left.
        let refused = false;
        w.net.says = (op) =>
          w.mine(op) ? { _tag: "failed", reason: refused ? "denied" : "unavailable" } : undefined;
        yield* w.connect(w.s);
        w.net.before = (op) =>
          Effect.suspend(() => {
            if (op._tag !== "commit" || refused) return Effect.void;
            refused = true;
            return w.s.sync;
          });
        yield* b.send(type(`ci --ticket ${draw.id + 1} as t8`), enter);
        yield* until("refused", () => refused);
        const said = () => b.log.filter((line) => line.includes(words.denied("r1")));
        yield* inTime("said", () => said().length > 0);
        yield* pass(20_000);
        expect(said()).toHaveLength(1);
        expect(running(b.output, "t8")).toBe(1);
      }),
    ),
  slow,
);

const looks = [500, 1500, 3500, 7500];
const slowly = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7400 }));
// Plants: no look after the receipt; one look alone; the same wait each time; go on after the answer.
it.effect.prop(
  "U17 property: with no wake a start is seen at the first look after it, half a second after its receipt and then after twice the wait, and one before the first look leaves no state",
  { ...draws, time: Arbitrary.schema(slowly) },
  ({ time, ...draw }) =>
    Effect.forEach(
      [100, 450, 550, 1500, 3000, time],
      (time) =>
        alone(
          Effect.gen(function* () {
            const w = yield* world(draw);
            const door = yield* gate;
            w.gates.init = door.wait;
            const shown = yield* w.tab(w.s);
            yield* shown.send(type(w.launch), enter);
            yield* until("sent", () => w.net.asked.some((op) => op._tag === "commit"));
            yield* still;
            const asks = () => w.net.tried.filter((op) => op._tag === "followJobs").length;
            const before = asks();
            yield* pass(time);
            yield* door.open;
            const past = looks.filter((look) => look <= time).length;
            let now = time;
            for (; !running(shown.output) && now < 9000; now += 50) yield* pass(50);
            // A look at the very moment of the start may miss it.
            expect(now, `a start of ${time} ms`).toBeLessThanOrEqual(looks[past]! + 50);
            if (time < 500) expect(shown.output.flatMap(statesIn)).toEqual([]);
            expect(asks() - before).toBeLessThanOrEqual(past + 1);
            const seen = asks();
            yield* pass(9500 - now);
            expect(asks()).toBe(seen);
          }),
        ),
      { discard: true },
    ),
  slow,
);

// Plants: go on looking with no connection; wait for the usual look once it is back.
it.effect.prop(
  "U18 property: with the connection away or the prompt closed no request follows a start, and the looks begin again when it is back",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const door = yield* gate;
        w.gates.init = door.wait;
        const shown = yield* w.tab(w.s);
        yield* shown.send(type(w.launch), enter);
        yield* until("sent", () => w.net.asked.some((op) => op._tag === "commit"));
        yield* still;
        if (draw.order) yield* shown.send(key("d", "d", true));
        else yield* w.cut;
        yield* still;
        // The receiver asks once a second to be connected again. All the rest comes from the prompt.
        const count = () => w.net.tried.filter((op) => op._tag !== "receive").length;
        // This computer notices the lost connection at its next look at its own list.
        yield* pass(1100);
        const tried = count();
        for (let i = 0; i < 16; i++) yield* pass(500);
        expect(count()).toBe(tried);
        if (draw.order) return;
        yield* pass(900);
        yield* w.connect(w.s);
        yield* pass(1100);
        yield* door.open;
        for (let i = 0; i < 40 && !running(shown.output); i++) yield* pass(100);
        expect(running(shown.output)).toBe(1);
      }),
    ),
  slow,
);

// Plants: show what this computer knows before the project was heard; hold it back also with no connection.
it.effect.prop(
  "U19 property: a new prompt says nothing of an older start until the project was heard about its jobs, unless the connection is away",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const door = yield* gate;
        w.gates.init = door.wait;
        const first = yield* w.tab(w.s);
        yield* first.send(type(w.launch), enter);
        yield* until("sent", () => w.net.asked.some((op) => op._tag === "commit"));
        yield* still;
        yield* first.send(key("d", "d", true));
        yield* pass(5000);
        if (!draw.order) yield* door.open;
        const reply = yield* gate;
        w.net.before = (op) => (op._tag === "followJobs" ? reply.wait : Effect.void);
        const next = yield* w.tab(w.s, false);
        yield* pass(80);
        yield* pass(3000);
        expect(next.output.flatMap(statesIn)).toEqual([]);
        if (draw.order) {
          yield* w.cut;
          yield* reply.open;
          yield* pass(1000);
          expect(states(next)).toEqual([connection + " · " + w.launch]);
          // What it said stays until the answer, also while the first reply is on its way.
          const back = yield* gate;
          w.net.before = (op) => (op._tag === "followJobs" ? back.wait : Effect.void);
          yield* w.connect(w.s);
          yield* pass(3000);
          expect(states(next)).toEqual([answer + " · " + w.launch]);
          yield* door.open;
          yield* back.open;
          yield* inTime("answered", () => running(next.output) > 0);
          oneOf(next.output, w.launch);
          return;
        }
        yield* reply.open;
        yield* until("answered", () => running(next.output) > 0);
        yield* pass(15_000);
        expect(next.output.flatMap(statesIn)).toEqual([]);
      }),
    ),
  slow,
);

// Plants: forget how a start ended when the project says it before the reply to the line.
it.effect.prop(
  "U20 property: an end that is known before the slow reply to its line is said once, and no state is left",
  draws,
  (draw) =>
    Effect.forEach(
      ["taken", "quiet"] as const,
      (how) =>
        alone(
          Effect.gen(function* () {
            const w = yield* world(draw, how === "taken");
            const shown = yield* w.tab(w.s);
            if (how === "taken") {
              const door = yield* gate;
              yield* shown.send(type(`ci --ticket ${draw.id + 1} as t7`), enter);
              yield* inTime("ran", () => running(shown.output) > 0);
              w.gates.flow = door.wait;
              yield* door.open;
            }
            w.net.after = (op) => (op._tag === "commit" ? Effect.sleep("12 seconds") : Effect.void);
            yield* shown.send(type(w.launch), enter);
            yield* still;
            yield* pass(2000);
            expect(states(shown)).toHaveLength(1);
            for (let i = 0; i < 15; i++) yield* pass(1000);
            const end = how === "taken" ? "t7 not started" : "t7 started";
            const said = () => shown.log.filter((line) => line.includes(end));
            yield* inTime("said", () => said().length > 0);
            yield* pass(20_000);
            expect(said()).toHaveLength(1);
            expect(states(shown)).toEqual([]);
          }),
        ),
      { discard: true },
    ),
  slow,
);

// Plants: count an end as told when it is handed out.
it.effect.prop(
  "U21 property: an end that nobody was there for is said by the next prompt that prints, also after one that closed before the project was heard",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const first = yield* w.tab(w.s);
        w.net.loses = (op) => op._tag === "commit";
        w.net.says = (op) =>
          op._tag === "commit" ? { _tag: "failed", reason: "unavailable" } : undefined;
        yield* first.send(type(w.launch), enter);
        yield* pass(2000);
        expect(states(first)).toHaveLength(1);
        yield* first.send(key("d", "d", true));
        yield* pass(1000);
        yield* w.cut;
        const refused = () => w.net.asked.filter((op) => op._tag === "commit").length;
        w.net.says = (op) =>
          op._tag === "commit" ? { _tag: "refused", reason: "denied" } : undefined;
        w.net.loses = () => false;
        const before = refused();
        yield* w.connect(w.s);
        yield* inTime("refused", () => refused() > before);
        const reply = yield* gate;
        w.net.before = (op) => (op._tag === "followJobs" ? reply.wait : Effect.void);
        const next = yield* w.tab(w.s, false);
        yield* pass(500);
        yield* next.send(key("d", "d", true));
        yield* still;
        yield* reply.open;
        const last = yield* w.tab(w.s, false);
        yield* pass(12_000);
        const all = [first, next, last].flatMap(({ log }) => log);
        expect(all.filter((line) => line.includes("t7 not started"))).toHaveLength(1);
      }),
    ),
  slow,
);

// Plants: count an end as told when it is handed out; when its line is not due yet.
it.effect.prop(
  "U23 property: a prompt that closes at any point between the decision and its next look leaves the end to the next one, which says it",
  { ...draws, time: Arbitrary.schema(slowly) },
  ({ time, ...draw }) =>
    Effect.forEach(
      ["taken", "quiet"].flatMap((how) => [0, 950, 4000, time].map((time) => ({ how, time }))),
      ({ how, time }) =>
        alone(
          Effect.gen(function* () {
            const w = yield* world(draw, how === "taken");
            const shown = yield* w.tab(w.s);
            if (how === "taken") {
              yield* shown.send(type(`ci --ticket ${draw.id + 1} as t7`), enter);
              yield* inTime("ran", () => running(shown.output) > 0);
            }
            const door = yield* gate;
            w.gates.flow = door.wait;
            const sent = () => w.net.asked.filter((op) => op._tag === "commit").length;
            const before = sent();
            yield* shown.send(type(w.launch), enter);
            yield* until("sent", () => sent() > before);
            yield* pass(time);
            yield* door.open;
            yield* shown.send(key("d", "d", true));
            yield* still;
            const next = yield* w.tab(w.s, false);
            for (let i = 0; i < 12; i++) yield* pass(1000);
            const end = how === "taken" ? "t7 not started · the name is taken." : "t7 started";
            const said = [...shown.log, ...next.log].filter((line) => line.includes(end));
            expect(said, `${how}, closed after ${time} ms`).toHaveLength(1);
            expect(states(next)).toEqual([]);
          }),
        ),
      { discard: true },
    ),
  slow,
);

// Plants: count any reply about jobs as all of them; count a lost one; hold back a start typed in this prompt.
it.effect.prop(
  "U24 property: a new prompt has heard the project once its whole history came, and a start typed in it before that has its state at once",
  draws,
  (draw) =>
    Effect.forEach(
      ["lost", "parts", "typed"] as const,
      (how) =>
        alone(
          Effect.gen(function* () {
            const w = yield* world(draw);
            const reply = yield* gate;
            if (how === "typed") {
              const door = yield* gate;
              w.gates.init = door.wait;
              w.net.before = (op) => (op._tag === "followJobs" ? reply.wait : Effect.void);
              const shown = yield* w.tab(w.s);
              yield* shown.send(type(w.launch), enter);
              yield* pass(2000);
              expect(states(shown)).toEqual([answer + " · " + w.launch]);
              expect(shown.output.filter((frame) => frame.includes(" pending"))).toEqual([]);
              return;
            }
            const first = yield* w.tab(w.s);
            const door = yield* gate;
            w.gates.init = door.wait;
            yield* first.send(type(w.launch), enter);
            yield* until("sent", () => w.net.asked.some((op) => op._tag === "commit"));
            yield* first.send(key("d", "d", true));
            yield* pass(5000);
            yield* door.open;
            let asked = 0;
            const jobs = (op: { _tag: string }) => op._tag === "followJobs";
            if (how === "lost") w.net.loses = (op) => jobs(op) && ++asked === 1;
            else {
              w.net.before = (op) => (jobs(op) && asked ? reply.wait : Effect.void);
              const after = { through: Position.make(0), jobs: [] };
              const part = { rows: [], after, more: true, refused: [], started: [] };
              w.net.says = (op) =>
                jobs(op) && ++asked === 1 ? { _tag: "jobRows", reply: part } : undefined;
            }
            const next = yield* w.tab(w.s, false);
            yield* pass(5000);
            expect(asked).toBeGreaterThan(0);
            yield* reply.open;
            yield* inTime("answered", () => running(next.output) > 0);
            expect(next.output.flatMap(statesIn)).toEqual([]);
          }),
        ),
      { discard: true },
    ),
  slow,
);

// Plant: let two reads of this computer's list overlap.
it.effect.prop(
  "U25 property: a slow look at this computer's own list never takes away the state of a start that left meanwhile",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const door = yield* gate;
        w.gates.init = door.wait;
        const lag = yield* gate;
        let typed = false;
        let held = false;
        const { prompt } = w.s.shell;
        const shell = {
          ...w.s.shell,
          prompt: (path: string) =>
            Effect.map(prompt(path), (bound) => ({
              ...bound,
              display: Effect.map(bound.display, (display) => ({
                ...display,
                waiting: Effect.tap(display.waiting!, () => {
                  if (!typed || held) return Effect.void;
                  held = true;
                  return lag.wait;
                }),
              })),
            })),
        };
        const shown = yield* w.tab({ ...w.s, shell } as Session);
        typed = true;
        yield* shown.send(type(w.launch), enter);
        yield* until("sent", () => w.net.asked.some((op) => op._tag === "commit"));
        expect(held).toBe(true);
        yield* pass(2000);
        yield* lag.open;
        yield* pass(10);
        expect(states(shown)).toEqual([answer + " · " + w.launch]);
      }),
    ),
  slow,
);

// Plant: take a saved start again as a new one.
it.effect.prop(
  "U26 property: a refusal that was said is not said again after the connection is back, though its receipt was lost",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const shown = yield* w.tab(w.s);
        yield* shown.send(type(`ci --ticket ${draw.id + 1} as t7`), enter);
        yield* inTime("ran", () => running(shown.output) > 0);
        w.net.loses = (op) => op._tag === "commit";
        yield* shown.send(type(w.launch), enter);
        const said = ({ log }: Shown) => log.filter((line) => line.includes("t7 not started"));
        yield* inTime("said", () => said(shown).length > 0);
        yield* w.cut;
        yield* w.connect(w.s);
        yield* pass(12_000);
        const next = yield* w.tab(w.s, false);
        yield* pass(12_000);
        expect(said(shown)).toHaveLength(1);
        expect(said(next)).toEqual([]);
      }),
    ),
  slow,
);

// Plant: leave out that the reply itself said how the line ended.
it.effect.prop(
  "U28 property: a line that its first reply refuses is over, and no later prompt says so again",
  draws,
  (draw) =>
    alone(
      Effect.gen(function* () {
        const w = yield* world(draw);
        const shown = yield* w.tab(w.s);
        w.net.says = (op) =>
          op._tag === "commit" ? { _tag: "refused", reason: "denied" } : undefined;
        yield* shown.send(type(w.launch), enter);
        yield* pass(2000);
        expect(states(shown)).toEqual([]);
        expect(shown.log.join("\n")).toContain("could not accept this line");
        const next = yield* w.tab(w.s, false);
        yield* pass(12_000);
        for (const { log } of [shown, next]) expect(log.join("\n")).not.toContain("not started");
      }),
    ),
  slow,
);
