// How a step's call ends the process that started it, a script: `ProcessLedger.endFlow`, beside a stop, a kill and any other end.
import { expect, it } from "@effect/vitest";
import type { Entry, RemoteLedger } from "@kalfa/ledger";
import { RemoteLedger as Remote } from "@kalfa/ledger";
import { Deferred, Effect, Fiber, Option, Schedule, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Process, Program } from "./index.ts";
import * as programs from "./index.ts";
import { entriesOf, memoryLedger } from "./JournalLedger.test-support.ts";
import { ProcessLedger } from "./ledger.ts";
import { nameOf, untilEffect } from "./Process.test-support.ts";
import {
  everyWrap,
  type Name,
  refusing,
  run,
  settle,
  world,
} from "./ProcessLedger.acting.test-support.ts";
import { on, ready } from "./ProcessLedger.recover.test-support.ts";

const lost = { _tag: "defect", class: "Lost" } as const;
const boss = nameOf("boss");
const desk = nameOf("desk");
const idle = nameOf("idle");
/** What `idle` started, and a script that has nothing to do with this one. */
const kid = nameOf("kid");
const aside = nameOf("aside");
const why = Schema.decodeUnknownSync(
  Schema.Struct({
    reason: Schema.Struct({ _tag: Schema.String, class: Schema.optionalKey(Schema.String) }),
  }),
);

const endsOf = (rows: Iterable<Pick<Entry, "type" | "body">>) =>
  Array.from(rows).flatMap(({ type, body }) => {
    if (type === "released") return [type];
    if (type !== "exited") return [];
    const { reason } = why(body);
    return [reason.class ?? reason._tag];
  });

const life = Schema.Struct({ pid: Schema.String });

type Call = (n: number) => Effect.Effect<number>;
/** A script stand-in with two steps: `desk`, which asks its host, and `idle`, which only starts a process of its own. A 2 dies after `dying`, a 3 finishes, and a 4 is `busy`. */
const cast = Effect.fnUntraced(function* (
  way: Parameters<typeof refusing>[0] | "init",
  around: Parameters<typeof refusing>[1],
  call: Call,
  {
    role = "flow",
    busy = Effect.void,
    dying = Effect.void,
    restart,
    guarded = true,
    version,
  }: {
    role?: "flow" | "root";
    busy?: Effect.Effect<void>;
    dying?: Effect.Effect<void>;
    restart?: Schedule.Schedule<unknown>;
    guarded?: boolean;
    version?: string;
  } = {},
) {
  const { desk: asks, log } = refusing(way === "init" ? "plain" : way, around, call);
  const asking: Program.Any =
    way === "init" ? asks.pipe(Program.init(() => Effect.asVoid(call(1)))) : asks;
  const quiet = Program.make("quiet").pipe(Program.inputs(Schema.Int, () => Effect.void));
  const hands = Program.make("hands").pipe(
    Program.inputs(Schema.Int, () =>
      Effect.asVoid(Process.startChild({ name: kid, program: quiet })),
    ),
  );
  const starts = Program.make("boss").pipe(
    Program.inputs(Schema.Int, function* (n) {
      if (n === 2) return yield* Effect.andThen(dying, Effect.die(new Error("boss")));
      if (n === 3) return yield* Process.finish;
      if (n === 4) return yield* busy;
      yield* Process.startChildren([
        { name: idle, program: hands },
        { name: desk, program: asking as typeof quiet },
      ]);
    }),
  );
  const script = restart ? Program.supervise(starts, { restart }) : starts;
  const players = [script, asking as typeof quiet, hands, quiet] as const;
  /** The same host on the ledger in the context. */
  const again = world(
    players,
    guarded,
    undefined,
    undefined,
    new Map(version ? [[script, version]] : []),
  );
  const w = yield* again;
  const first = yield* w.open;
  // Started first, so whoever looks for just any script finds this one.
  ready(yield* first.p.startChild({ name: aside, program: quiet, role: "flow" }, { id: "aside" }));
  const start = first.p.startChild(
    { name: boss, program: script, role, ...(version && { version }) },
    { id: "boss" },
  );
  ready(yield* start.pipe(Effect.provideService(Process, first.p)));
  const has = (name: Name, type: string) =>
    untilEffect(w.facts(name), (rows) => rows.some((row) => row.type === type), name + " " + type);
  yield* w.tell(boss, "go", 1);
  yield* has(idle, "started");
  yield* w.tell(idle, "kid", 1);
  yield* has(kid, "started");
  if (way !== "init") yield* has(desk, "started");
  /** How a process ended: the reason of each exit, then each release. */
  const ends = (name: Name) => Effect.map(w.facts(name), endsOf);
  return { ...w, ...first, again, log, has, ends };
});
const closes = (close: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const closed = yield* Effect.forkChild(close);
    yield* untilEffect(
      Effect.sync(() => closed.pollUnsafe() !== undefined),
      (is) => is,
      "the host closes",
    );
  });

// PE1. Plants: end only the step; interrupt only the step, not the fiber that asked; give the step its grace time; leave the steps of a
// script from the start file, or what a step started; or end just any script.
it.effect.each(
  (["plain", "quick", "later"] as const).flatMap((way) =>
    [undefined, ...everyWrap].map((wrap, i) => [way, wrap, i % 2 ? "flow" : "root"] as const),
  ),
)(
  "PE1: a step ends its script from inside a call, whatever is around it: once, for the reason it gave, with every step, at that moment, and nothing of the step goes on: %s, %s, %s",
  ([way, wrap, role]) =>
    run(
      Effect.gen(function* () {
        const asked: number[] = [];
        const f = yield* cast(
          way,
          wrap ? { outside: wrap, ...(way !== "plain" && { inside: wrap }) } : {},
          (n) =>
            Effect.suspend(() => {
              asked.push(n);
              return n === 1 ? ProcessLedger.endFlow(lost) : Effect.succeed(n);
            }),
          { role },
        );
        yield* f.tell(desk, "one", 1);
        yield* f.tell(desk, "two", 2);
        // The clock never moves here.
        yield* f.has(boss, "released");
        yield* settle;
        expect(yield* f.ends(boss)).toEqual(["Lost", "released"]);
        for (const step of [desk, idle, kid]) expect((yield* f.ends(step)).at(-1)).toBe("released");
        expect((yield* f.facts(aside)).map((row) => row.type)).toEqual(["starting", "started"]);
        expect(asked).toEqual([1]);
        expect(f.log.filter((line) => !line.startsWith("closed"))).toEqual(["starts 1 with 0"]);
        yield* closes(f.close);
      }),
    ),
);

// PE2. Plant: write no reason for a script whose step ended it while it ran again at boot.
it.effect.each(["plain", "init"] as const)(
  "PE2: a script that a step ends in an init, or while the step runs again as its host opens, ends for that reason too: %s",
  (way) =>
    run(
      Effect.gen(function* () {
        let life = 1;
        const calls: number[] = [];
        const f = yield* cast(way, {}, () =>
          Effect.suspend(() => {
            calls.push(life);
            return life === 1
              ? Effect.andThen(ProcessLedger.parked, Effect.never)
              : Effect.andThen(ProcessLedger.parked, ProcessLedger.endFlow(lost));
          }),
        );
        yield* f.tell(desk, "one", 1);
        yield* untilEffect(
          Effect.sync(() => calls.length),
          (n) => n === 1,
          "it asks",
        );
        yield* f.close;
        life = 2;
        const { close } = yield* f.open;
        yield* f.has(boss, "released");
        yield* settle;
        expect(yield* f.ends(boss)).toEqual(["Lost", "released"]);
        for (const step of [desk, idle]) expect((yield* f.ends(step)).at(-1)).toBe("released");
        expect(calls).toEqual([1, 2]);
        yield* closes(close);
      }),
    ),
);

const actions = ["stop", "kill"] as const;
const told = { stop: "shutdown", kill: "killed" } as const;

// PE3. Plant: do not read the Ledger, and an end that a person decided first gets the step's reason.
it.effect.each(actions)(
  "PE3: a %s that is saved before the step asks for the end keeps its own reason: the script is released once, by it",
  (action) =>
    run(
      Effect.gen(function* () {
        const f = yield* cast("plain", {}, () => ProcessLedger.endFlow(lost));
        const { carry } = yield* f.decide(boss);
        yield* f.tell(desk, "one", 1);
        yield* settle;
        expect(yield* f.ends(boss)).toEqual([]);
        // The step that asked closes at once. The clock never moves here.
        yield* Effect.forkChild(carry(action));
        yield* f.has(boss, "released");
        yield* settle;
        expect(yield* f.ends(boss)).toEqual([told[action], "released"]);
        for (const step of [desk, idle]) expect((yield* f.ends(step)).at(-1)).toBe("released");
        yield* closes(f.close);
      }),
    ),
);

// PE4. Plant: set no reason of its own before the interrupt, and the later one is told.
it.effect.each(actions)(
  "PE4: a %s that is saved just after the step read the Ledger finds the script ending: one exit, one release, and the stop itself ends",
  (action) => {
    let armed: Effect.Effect<unknown, unknown> | undefined;
    // Runs once, right after the next read of the script's facts.
    const raced = (ledger: RemoteLedger["Service"]): RemoteLedger["Service"] => ({
      ...ledger,
      read: (stream, after, options) =>
        Stream.concat(
          ledger.read(stream, after, options),
          Stream.fromEffectDrain(
            Effect.suspend(() => {
              const now = stream === ProcessLedger.streamOf(boss) ? armed : undefined;
              if (now) armed = undefined;
              return Effect.orDie(now ?? Effect.void);
            }),
          ),
        ),
    });
    return run(
      Effect.gen(function* () {
        const calls: number[] = [];
        const carried = yield* Deferred.make<void>();
        const f: Effect.Success<ReturnType<typeof cast>> = yield* cast("plain", {}, (n) =>
          Effect.suspend(() => {
            calls.push(n);
            armed = Effect.gen(function* () {
              const { carry } = yield* f.decide(boss);
              yield* Effect.forkDetach(
                Effect.andThen(carry(action), Deferred.succeed(carried, undefined)),
              );
            });
            return ProcessLedger.endFlow(lost);
          }),
        );
        yield* f.tell(desk, "one", 1);
        yield* f.tell(desk, "two", 2);
        yield* f.has(boss, "released");
        yield* Deferred.await(carried);
        yield* settle;
        const types = (yield* f.facts(boss)).map((row) => row.type);
        expect(types.indexOf("stopping")).toBeLessThan(types.indexOf("exited"));
        expect(yield* f.ends(boss)).toEqual(["Lost", "released"]);
        expect(calls).toEqual([1]);
        yield* closes(f.close);
      }),
      raced,
    );
  },
);

/** A ledger that does this before each write to a stream. */
const writing =
  (before: (stream: string, type: string) => Effect.Effect<void>) =>
  (ledger: RemoteLedger["Service"]): RemoteLedger["Service"] => ({
    ...ledger,
    append: (stream, key, entry, options) =>
      Effect.andThen(before(stream, entry.type), ledger.append(stream, key, entry, options)),
  });

// PE5. Plant: end a script that already closes, and one whose journal could not be written tells this reason later in place of its own.
it.effect.each([
  "asked",
  "died",
  "lost its journal",
  "finished",
  "held",
  "held, opened again",
] as const)(
  "PE5: a script that already ends, ended or is held stays as it is when a step asks for its end: %s",
  (state) => {
    let away = false;
    return run(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const busy = Deferred.await(gate);
        const held = state.startsWith("held");
        const calls: number[] = [];
        const f = yield* cast(
          "plain",
          {},
          (n) => {
            calls.push(n);
            return ProcessLedger.endFlow(lost);
          },
          {
            busy,
            // The host's trouble, so the script saves no end: a death of its own would end it.
            ...(state === "died" && {
              dying: ProcessLedger.hostWork(Effect.die(new Error("host"))),
            }),
            ...(held && { restart: Schedule.recurs(0) }),
            role: state === "finished" || held ? "root" : "flow",
          },
        );
        let { p, close } = f;
        if (state === "asked") {
          yield* f.tell(boss, "busy", 4);
          yield* settle;
          yield* Effect.forkChild(p.terminateChild(boss, { id: "end" }));
          yield* f.has(boss, "closing");
        }
        if (state === "died" || held) yield* f.tell(boss, "die", 2);
        if (state === "finished") yield* f.tell(boss, "finish", 3);
        if (state === "finished") yield* f.has(boss, "released");
        if (held) yield* f.has(boss, "ended");
        if (state === "lost its journal") {
          away = true;
          yield* f.tell(boss, "busy", 4);
          yield* Deferred.succeed(gate, undefined);
        }
        yield* settle;
        if (state === "held, opened again") {
          yield* close;
          ({ p, close } = yield* f.open);
        }
        const before = yield* f.facts(boss);
        yield* f.tell(desk, "one", 1);
        yield* settle;
        expect(calls).toEqual([1]);
        expect(yield* f.facts(boss)).toEqual(before);
        yield* Deferred.succeed(gate, undefined);
        if (state === "asked") {
          yield* f.has(boss, "released");
          expect(yield* f.ends(boss)).toEqual(["shutdown", "released"]);
        }
        if (state === "lost its journal") {
          expect(away).toBe(false);
          const { carry } = yield* f.decide(boss);
          yield* Effect.forkChild(carry("stop"));
          yield* f.has(boss, "released");
          expect(yield* f.ends(boss)).toEqual(["Error", "released"]);
        }
        if (held) {
          yield* Effect.forkChild(p.terminateChild(boss, { id: "end" }));
          yield* f.has(boss, "released");
          expect((yield* f.ends(boss)).filter((end) => end === "released")).toHaveLength(1);
        }
        yield* closes(close);
      }),
      writing((stream) =>
        Effect.suspend(() => {
          if (!away || !stream.startsWith("journal/" + boss + "#")) return Effect.void;
          away = false;
          return Effect.die(new Error("no answer"));
        }),
      ),
    );
  },
);

// PE6. Plants: let a second end change the first one's reason; let a refusal win over an end; or let the work go on once its job ends: then the
// step takes its next input.
it.effect.each(["two ends", "a refusal, then an end", "an end, then a refusal"] as const)(
  "PE6: %s asked for at the same moment end the script once, for the first reason, and its step takes no other input",
  (what) => {
    // The script's end is slow to be saved, so its step has all the time to go on.
    const saves = Deferred.makeUnsafe<void>();
    return run(
      Effect.gen(function* () {
        const end = ProcessLedger.endFlow(lost);
        const both = {
          "two ends": [end, ProcessLedger.endFlow({ _tag: "defect", class: "Second" })],
          "a refusal, then an end": [ProcessLedger.deny, end],
          "an end, then a refusal": [end, ProcessLedger.deny],
        }[what];
        const f = yield* cast("plain", {}, (n) =>
          n === 1
            ? Effect.as(
                Effect.uninterruptible(
                  Effect.all(both.map(Effect.exit), { concurrency: "unbounded" }),
                ),
                n,
              )
            : Effect.succeed(n),
        );
        // A law that fails must not hold its own host.
        yield* Effect.addFinalizer(() => Deferred.succeed(saves, undefined));
        yield* f.tell(desk, "one", 1);
        yield* f.tell(desk, "two", 2);
        const log = Effect.sync(() => f.log);
        yield* untilEffect(log, (all) => all.includes("closed 1"), "the step closes");
        yield* settle;
        expect(f.log.filter((line) => line.startsWith("starts"))).toEqual(["starts 1 with 0"]);
        yield* Deferred.succeed(saves, undefined);
        yield* f.has(boss, "released");
        yield* settle;
        expect(yield* f.ends(boss)).toEqual(["Lost", "released"]);
        expect(f.log.filter((line) => line.startsWith("starts"))).toEqual(["starts 1 with 0"]);
        yield* closes(f.close);
      }),
      writing((stream, type) =>
        stream === ProcessLedger.streamOf(boss) && type === "exited"
          ? Deferred.await(saves)
          : Effect.void,
      ),
    );
  },
);

// PE7. Plants: do not say that a script which waited to start again ended, and its saved facts leave it waiting for ever.
it.effect.each([
  "waits to start again",
  "starts again",
  "starts again as its host opens",
  "waits by its own plan as its host opens",
] as const)("PE7: a script that died and %s ends when a step asks for it", (state) =>
  run(
    Effect.gen(function* () {
      let life = 1;
      const own = state.startsWith("waits by");
      const f = yield* cast("plain", {}, () => ProcessLedger.endFlow(lost), {
        ...(own
          ? { role: "root", version: "1", restart: ProcessLedger.restartAfter([3_600_000]) }
          : { restart: Schedule.spaced("1 hour") }),
        dying: Effect.suspend(() =>
          life === 1 ? Effect.void : Effect.andThen(ProcessLedger.parked, Effect.never),
        ),
      });
      yield* f.tell(boss, "die", 2);
      yield* f.has(boss, "owed");
      let { close } = f;
      if (state !== "waits to start again") life = 2;
      yield* settle;
      if (state === "starts again") yield* TestClock.adjust("1 hour");
      if (state.endsWith("as its host opens")) {
        yield* close;
        ({ close } = yield* f.open);
      }
      yield* settle;
      yield* f.tell(desk, "one", 1);
      yield* f.has(boss, "released");
      expect((yield* f.facts(boss)).map((row) => row.type)).toEqual([
        "starting",
        "started",
        "exited",
        "owed",
        "ended",
        "released",
      ]);
      expect(yield* f.ends(boss)).toEqual(["Error", "released"]);
      yield* closes(close);
    }),
  ),
);

/** Every row of a ledger, in the order it was saved, and a new ledger that holds only the first ones: what a host finds that stopped there. */
const rowsOf = Effect.fnUntraced(function* (ledger: RemoteLedger["Service"]) {
  const streams = yield* Stream.runCollect(ledger.streams(""));
  const all = yield* Effect.forEach(streams, (stream) => entriesOf(ledger, stream));
  return all.flat().toSorted((a, b) => a.position - b.position);
});
const cutAt = Effect.fnUntraced(function* (rows: readonly Entry[], count: number) {
  const ledger = yield* memoryLedger();
  for (const { stream, id, type, body, metadata } of rows.slice(0, count))
    yield* ledger.append(stream, id, { type, body, metadata });
  return ledger;
});
const job = [boss, desk, idle, kid];

// PE9. Plants, in what a host does as it opens: end only the steps of a script that a room started; end the steps and leave what they started;
// or hold a script that waited to start again and was ended, as if its restarts had run out.
it.effect.each(
  (["flow", "root"] as const).flatMap((role) =>
    (["a step", "an init", "a step, while the script waits to start again"] as const).map(
      (what) => [role, what] as const,
    ),
  ),
)(
  "PE9: a host that stops after any row that the end of a script saves leaves nothing of it alive once it opens again: %s, ended from %s",
  ([role, what]) =>
    run(
      Effect.gen(function* () {
        const local = role === "root" && what.includes("waits");
        const f = yield* cast(
          what === "an init" ? "init" : "plain",
          {},
          () => Effect.andThen(ProcessLedger.parked, ProcessLedger.endFlow(lost)),
          {
            role,
            ...(what.includes("waits") && {
              restart: local ? ProcessLedger.restartAfter([3_600_000]) : Schedule.spaced("1 hour"),
            }),
            ...(local && { version: "1" }),
          },
        );
        if (what.includes("waits")) {
          yield* f.tell(boss, "die", 2);
          yield* f.has(boss, "owed");
          yield* settle;
        }
        const from =
          what === "an init"
            ? (yield* f.facts(desk))[0]!.position
            : (yield* rowsOf(f.ledger)).at(-1)!.position;
        if (what !== "an init") yield* f.tell(desk, "one", 1);
        yield* f.has(boss, "released");
        yield* settle;
        const rows = yield* rowsOf(f.ledger);
        const first = endsOf(yield* f.facts(boss));
        // From the row that made the step ask, to the last one.
        for (
          let count = rows.findIndex((row) => row.position > from) + 1;
          count <= rows.length;
          count++
        ) {
          const at = count + " of " + rows.length + ", after " + rows[count - 1]!.type;
          const ledger = yield* cutAt(rows, count);
          yield* on(
            ledger,
            Effect.gen(function* () {
              const w = yield* f.again;
              for (const _ of [1, 2]) {
                const { p, close } = yield* w.open;
                yield* settle;
                yield* settle;
                for (const name of job)
                  expect(Option.isNone(yield* p.whereis(name)), at + ": " + name).toBe(true);
                expect(Option.isSome(yield* p.whereis(aside)), at).toBe(true);
                yield* closes(close);
              }
              for (const name of job) {
                const types = (yield* w.facts(name)).map((row) => row.type);
                if (!types.length) continue;
                expect(types.at(-1), at + ": " + name).toBe("released");
                expect(
                  types.filter((type) => type === "released"),
                  at,
                ).toHaveLength(1);
              }
              // A script that starts again as its host opens has another life to end, so only its first reason is given.
              const ends = endsOf(yield* w.facts(boss));
              expect(ends[0], at).toBe(first[0]);
              if (!what.includes("waits")) expect(ends, at).toEqual(first);
            }),
          ).pipe(Effect.provideService(Remote, ledger));
        }
        yield* closes(f.close);
      }),
    ),
);

// PE10. Plants, in what a host does as it opens: end what any ended process started, with no guard too; or what one started that will start
// again.
it.effect.each(["finished, with no guard", "waits to start again"] as const)(
  "PE10: a host that opens leaves what a process started alive, if that process %s",
  (what) =>
    run(
      Effect.gen(function* () {
        const over = what !== "waits to start again";
        const f = yield* cast("plain", {}, Effect.succeed, {
          role: "root",
          guarded: !over,
          ...(!over && { restart: Schedule.spaced("1 hour") }),
        });
        const before = (yield* rowsOf(f.ledger)).length;
        yield* f.tell(boss, "end", over ? 3 : 2);
        yield* f.has(boss, over ? "released" : "owed");
        yield* settle;
        const rows = yield* rowsOf(f.ledger);
        for (let count = before + 1; count <= rows.length; count++) {
          const ledger = yield* cutAt(rows, count);
          yield* on(
            ledger,
            Effect.gen(function* () {
              const w = yield* f.again;
              const { p, close } = yield* w.open;
              yield* settle;
              for (const name of [desk, idle, kid])
                expect(
                  Option.isSome(yield* p.whereis(name)),
                  "after " + rows[count - 1]!.type + ": " + name,
                ).toBe(true);
              yield* closes(close);
            }),
          ).pipe(Effect.provideService(Remote, ledger));
        }
        yield* closes(f.close);
      }),
    ),
);

// PE11. Plants: name the life of the last opening in the exit though this one is saved, or this one though it is not; or let
// a failed read of the facts stop the end.
it.effect.each([
  "is ready",
  "saved that it is ready",
  "saved that it is ready, though its end cannot read the facts",
  "could not save yet that it is ready",
] as const)(
  "PE11: a script that %s in a second opening ends as the life that its facts name",
  (state) => {
    let second = false;
    const saves = Deferred.makeUnsafe<void>();
    let reached = false;
    /** The registry's reads of the script's facts, once the step may ask: the first decides the end, and the second names the life. */
    let reads: number | undefined;
    const wait = Effect.suspend(() => {
      reached = true;
      return Deferred.await(saves);
    });
    return run(
      Effect.gen(function* () {
        const asks = yield* Deferred.make<void>();
        const f = yield* cast("plain", {}, () =>
          Effect.suspend(() =>
            second
              ? Effect.andThen(Deferred.await(asks), ProcessLedger.endFlow(lost))
              : Effect.never,
          ).pipe((one) => Effect.andThen(ProcessLedger.parked, one)),
        );
        yield* f.tell(desk, "one", 1);
        yield* settle;
        yield* f.close;
        second = true;
        // The host waits for this script to be ready.
        const opening = yield* Effect.forkScoped(f.open);
        yield* Effect.addFinalizer(() => Deferred.succeed(saves, undefined));
        if (state === "is ready") yield* Fiber.join(opening);
        else
          yield* untilEffect(
            Effect.sync(() => reached),
            (is) => is,
            "it saves",
          );
        reads = 0;
        yield* Deferred.succeed(asks, undefined);
        yield* f.has(boss, "released");
        if (state !== "is ready") expect(reads).toBeGreaterThan(1);
        const { close } = yield* Fiber.join(opening);
        const pids = (yield* f.facts(boss)).flatMap(({ type, body }) =>
          type === "started" || type === "exited"
            ? [type + " " + Schema.decodeUnknownSync(life)(body).pid]
            : [],
        );
        const last = pids.findLast((one) => one.startsWith("started "))!;
        expect(pids.filter((one) => one.startsWith("exited "))).toEqual([
          last.replace("started", "exited"),
        ]);
        expect(pids).toHaveLength(state.startsWith("could") ? 2 : 3);
        expect(yield* f.ends(boss)).toEqual(["Lost", "released"]);
        yield* closes(close);
      }),
      (ledger) => ({
        ...ledger,
        read: (stream, after, how) =>
          Stream.suspend(() => {
            const named =
              reads !== undefined &&
              stream === ProcessLedger.streamOf(boss) &&
              how?.types !== undefined &&
              ++reads === 2;
            return named && state.endsWith("cannot read the facts")
              ? Stream.die(new Error("no facts"))
              : ledger.read(stream, after, how);
          }),
        append: (stream, key, entry, options) => {
          const save = ledger.append(stream, key, entry, options);
          if (!second || stream !== ProcessLedger.streamOf(boss) || entry.type !== "started")
            return save;
          if (state === "is ready") return save;
          return state.startsWith("could")
            ? Effect.andThen(wait, save)
            : Effect.tap(save, () => wait);
        },
      }),
    );
  },
);

// PE12. Plant: let the program's own time limit cut the request while the host still decides, and the step goes on in a job that nobody ends.
it.effect("PE12: a time limit of the program does not take back the end it asked for", () => {
  const read = Deferred.makeUnsafe<void>();
  let slow = false;
  return run(
    Effect.gen(function* () {
      const f = yield* cast("plain", {}, (n) =>
        Effect.suspend(() => {
          slow = true;
          return Effect.as(Effect.timeoutOption(ProcessLedger.endFlow(lost), "1 second"), n);
        }),
      );
      yield* Effect.addFinalizer(() => Deferred.succeed(read, undefined));
      yield* f.tell(desk, "one", 1);
      yield* settle;
      expect(slow).toBe(true);
      yield* TestClock.adjust("1 second");
      yield* settle;
      yield* settle;
      expect(f.log).toEqual(["starts 1 with 0"]);
      yield* Deferred.succeed(read, undefined);
      yield* f.has(boss, "released");
      yield* settle;
      expect(yield* f.ends(boss)).toEqual(["Lost", "released"]);
      expect(f.log.filter((line) => line.startsWith("done"))).toEqual([]);
      yield* closes(f.close);
    }),
    (ledger) => ({
      ...ledger,
      read: (stream, after, options) =>
        slow && stream === ProcessLedger.streamOf(boss)
          ? Stream.unwrap(Effect.as(Deferred.await(read), ledger.read(stream, after, options)))
          : ledger.read(stream, after, options),
    }),
  );
});

// PE8. Plant: export it from the entry point.
it("PE8: the entry point that a program imports has no way to end a script or to refuse a step", () => {
  const seen = new Set<unknown>();
  const names: string[] = [];
  const walk = (value: unknown) => {
    if ((typeof value !== "object" && typeof value !== "function") || value === null) return;
    if (seen.has(value)) return;
    seen.add(value);
    if (value === ProcessLedger.endFlow || value === ProcessLedger.deny) names.push("found");
    for (const [name, one] of Object.entries(value)) {
      if (["endFlow", "deny", "EndOwner", "Refusable"].includes(name)) names.push(name);
      walk(one);
    }
  };
  for (const [name, one] of Object.entries(programs)) {
    if (["endFlow", "deny", "EndOwner", "Refusable"].includes(name)) names.push(name);
    if (["Process", "Program", "State", "Tool"].includes(name)) walk({ ...(one as object) });
  }
  expect(names).toEqual([]);
});

// PE13. Plant, in what a host does as it opens: skip another registry's start only after the rule for what an ended process started.
it.effect(
  "PE13: a host that opens never ends what another registry's process started, also when the host of that one stopped while it ended",
  () =>
    run(
      Effect.gen(function* () {
        const quiet = Program.make("quiet").pipe(Program.inputs(Schema.Int, () => Effect.void));
        const f = yield* world([quiet]);
        const away = yield* ProcessLedger.recover({
          place: Process.Place.make("elsewhere"),
          programs: [quiet],
        });
        const first = ready(
          yield* away.startChild({ name: desk, program: quiet }, { id: "first" }),
        );
        yield* away.startChild(
          { name: kid, program: quiet },
          { id: "second", caller: { name: desk, pid: first.pid } },
        );
        yield* away.terminateChild(desk, { id: "over" });
        const rows = yield* rowsOf(f.ledger);
        const released = rows.findLastIndex((row) => row.type === "released");
        // The other registry stopped just before this row.
        const ledger = yield* cutAt(rows, released);
        yield* on(
          ledger,
          Effect.gen(function* () {
            const again = yield* world([quiet]);
            const saved = Effect.all([again.facts(desk), again.facts(kid)]);
            const before = yield* saved;
            expect(before.map((kept) => kept.at(-1)!.type)).toEqual(["exited", "started"]);
            for (const _ of [1, 2]) {
              const { close } = yield* again.open;
              yield* settle;
              yield* close;
              expect(yield* saved).toEqual(before);
            }
          }),
        ).pipe(Effect.provideService(Remote, ledger));
      }),
    ),
);
