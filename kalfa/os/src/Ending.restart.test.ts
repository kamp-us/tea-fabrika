import { expect, it } from "@effect/vitest";
import { Ledger, RemoteLedger, StorageFailed } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { JournalLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Context,
  Deferred,
  Effect,
  ErrorReporter,
  Exit,
  Layer,
  Redacted,
  Schema,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { actions, job, line } from "./Confirmation.test-support.ts";
import {
  admitted,
  type Crash,
  crashing,
  ends,
  type Kind,
  hashInPlace,
  settle,
  watched,
} from "./EndingRestart.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { lab, nameOf } from "./Pause.test-support.ts";
import { roomHost } from "./RoomFlow.ts";
import { id, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

const room = "public";
const kinds: readonly Kind[] = ["service", "flow"];
// Each live runner checks the same few signatures and keys again, which took most of these laws' time.
// The real check runs once for each input here, and its answer is kept.
vi.mock(import("../../identity/src/internal/ed25519.ts"), async (original) => {
  const real = await original();
  const once = (check: (...given: Uint8Array[]) => boolean) => {
    const kept = new Map<string, boolean>();
    return (...given: Uint8Array[]) => {
      const key = given.map((bytes) => Buffer.from(bytes).toString("hex")).join();
      const answer = kept.get(key) ?? check(...given);
      kept.set(key, answer);
      return answer;
    };
  };
  return {
    ...real,
    isKey: once((bytes) => real.isKey(bytes!)),
    verifies: once((signature, bytes, key) => real.verifies(signature!, bytes!, key!)),
  };
});

hashInPlace();
const wait = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9000 })));
const cases = { ...draws, wait };

/** Around may stop the job at a chosen Ledger call. The live runner does everything else. */
const world = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  crash: Crash,
  around: Parameters<typeof watched>[1] = (work) => work,
  lost = false,
  spoil?: Parameters<typeof watched>[3],
) {
  let decided: Effect.Effect<boolean> = Effect.succeed(false);
  const c = crashing(
    crash,
    Effect.suspend(() => decided),
  );
  const programs = [c.worker, c.other];
  const f = yield* lab(draw, programs);
  decided = read(f.ledger, "os/endings").pipe(
    Effect.map((rows) => rows.length > 0),
    Effect.orDie,
  );
  const source = watched(f.ledger, around, lost, spoil);
  const home = { project: f.project, place: f.computer };
  const { runner } = yield* f.connect([f.guest], source);
  const raw = Context.make(Ledger, source);
  const { sendDoor } = yield* f.bind([f.guest]);
  const open = Effect.gen(function* () {
    const rooms = roomHost({ computer: home, programs, versions: c.versions }, runner, f.root, raw);
    const p = commands(runner, home, [f.guest], rooms.programs, f.root, raw, rooms);
    const registry = yield* rooms
      .recover(p.sendFrom, p.scripts)
      .pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
    return { registry, p };
  });
  const scope = yield* Scope.make();
  yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
  const { registry, p } = yield* open.pipe(Scope.provide(scope));
  const { name } = c.child;
  const caller = { name: "root", pid: Process.Pid.make("root") };
  const answer = started(
    yield* registry.start({ ...c.child, room }, { id: name, caller, root: f.root }),
  );
  const to = { name, id: answer.id, room, computer: f.computer };
  const healthy = yield* f.start(registry, nameOf("other"), c.other);
  const stream = "processes/" + name;
  const send = (key: string) =>
    p.submit(to, delivery(key), "boom").pipe(
      Effect.provideService(SendDoor, sendDoor),
      Effect.tap((sent) => Effect.sync(() => expect(sent._tag).toBe("accepted"))),
    );
  return {
    ...f,
    seen: c.seen,
    to,
    stream,
    healthy,
    registry,
    rows: read(f.ledger, stream),
    send: send("work"),
    sendAgain: send("again"),
    outcome: p.find().pipe(
      Effect.provideService(SendDoor, sendDoor),
      Effect.map((sent) => sent[0]?.outcome?._tag),
    ),
    reopen: Scope.close(scope, Exit.void).pipe(Effect.andThen(Effect.scoped(open))),
    reopenWith: <E>(use: Effect.Effect<void, E>) =>
      Effect.andThen(Scope.close(scope, Exit.void), Effect.scoped(Effect.andThen(open, use))),
  };
});
type World = Effect.Success<ReturnType<typeof world>>;

/** The job ended once, with its own defect, and nothing of it starts or ends again. */
const finished = Effect.fnUntraced(function* (w: World, ask: ReturnType<typeof job>) {
  const rows = yield* ends(w.ledger, w.to.name);
  expect(rows.at(-1)?.type).toBe("released");
  expect((yield* w.submit(line(ask), "prompt", ask))._tag).toBe("ended");
  // The defect that killed the first life stays on record.
  expect(rows.find((row) => row.type === "exited")).toMatchObject({
    body: { reason: { _tag: "defect", class: "Error" } },
  });
  const lives = rows.filter((row) => row.type === "started");
  // Every step that ran belongs to a life the Ledger admitted before the decision.
  const allowed = (yield* admitted(w.ledger, w.to.id)).length;
  if (w.seen.after > 0) expect(allowed).toBeGreaterThanOrEqual(w.seen.runs);
  // A restart is on record only for a life that was admitted.
  const restarts = (yield* read(w.ledger, "supervisor/" + w.to.name)).filter(
    (row) => row.type === "restart",
  );
  expect(restarts.length).toBeLessThanOrEqual(Math.max(allowed - 1, 0));
  expect(w.seen.after).toBeLessThanOrEqual(1);
  // No life becomes ready once the job is stopping.
  const stopping = rows.find((row) => row.type === "stopping")!;
  for (const life of lives) expect(life.position).toBeLessThan(stopping.position);
  return rows;
});
const stopHealthy = Effect.fnUntraced(function* (w: World) {
  const stop = job(w.healthy, "stop", id());
  expect((yield* w.submit(line(stop), "prompt", stop))._tag).toBe("ending");
  expect((yield* ends(w.ledger, w.healthy.name)).at(-1)?.type).toBe("released");
});

it.effect.prop(
  "F9 a live job owed a restart starts no step after a saved stop or kill, and a later stop finishes",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of kinds)
        for (const action of actions)
          for (const lost of [false, true]) {
            const waits = Array.from({ length: 1 + (draw.word % 4) }, () => draw.wait);
            const w = yield* world(draw, { kind, waits, dies: Infinity }, undefined, lost);
            const crashed = yield* Deferred.make<void>();
            w.seen.crashed = Effect.asVoid(Deferred.succeed(crashed, undefined));
            yield* w.send;
            yield* Deferred.await(crashed);
            // A wait of 0 is over at once, and a settled job would have no restart left to stop.
            if (draw.order && draw.wait > 0) yield* settle;
            const ask = job(w.to, action, id());
            expect((yield* w.submit(line(ask), "prompt", ask))._tag).toBe("ending");
            const rows = yield* finished(w, ask);
            const runs = w.seen.runs;
            expect(yield* w.outcome).toBe("interrupted");
            yield* stopHealthy(w);
            yield* w.reopen;
            yield* settle;
            expect(yield* w.rows).toEqual(rows);
            expect(w.seen.runs).toBe(runs);
          }
    }).pipe(Effect.scoped),
  depth,
);

for (const kind of kinds)
  for (const reply of ["at once", "late"])
    it.effect.prop(
      `F9 a decision at any Ledger call between a crash and the next step of a ${kind} either cancels that life or follows its admission, its reply ${reply}`,
      cases,
      (draw) =>
        Effect.gen(function* () {
          const caller = yield* Effect.context<never>();
          for (let cut = 0; ; cut++) {
            const action = actions[(cut + Number(draw.order)) % 2]!;
            expect(cut).toBeLessThan(200);
            let armed = false;
            let calls = 0;
            let decide: Effect.Effect<void> = Effect.void;
            let done = false;
            const at = Effect.suspend(() => {
              if (!armed || done || calls++ !== cut) return Effect.void;
              done = true;
              // With a late reply the end can start before the runner knows what its own call did.
              return Effect.andThen(
                Effect.uninterruptible(decide),
                reply === "late" ? settle : Effect.void,
              );
            });
            const w = yield* world(draw, { kind, waits: [draw.wait], dies: 1 }, (work) =>
              Effect.tap(work, () => at),
            );
            const ask = job(w.to, action, id());
            decide = w.submit(line(ask), "prompt", ask).pipe(
              Effect.map((answer) => expect(answer._tag).toBe("ending")),
              Effect.orDie,
              // The caller is not the job. Its write never carries the job's build.
              Effect.updateContext(() => caller),
            );
            w.seen.crashed = Effect.sync(() => {
              armed = true;
            });
            yield* w.send;
            for (let i = 0; i < 8 && !done && w.seen.runs < 2; i++) {
              yield* settle;
              yield* TestClock.adjust("2 seconds");
            }
            if (!done) {
              // The runner makes about 20 calls here. Far fewer would mean the law tests nothing.
              expect(cut).toBeGreaterThan(9);
              break;
            }
            const rows = yield* finished(w, ask);
            // Only the life that crashed ends on a defect.
            expect(
              rows.filter(
                (row) => row.type === "exited" && JSON.stringify(row.body).includes("defect"),
              ),
            ).toHaveLength(1);
            // A step admitted before the decision may still answer. Any other send was interrupted.
            expect(w.seen.runs === 2 ? ["answered", "interrupted"] : ["interrupted"]).toContain(
              yield* w.outcome,
            );
            yield* stopHealthy(w);
          }
        }).pipe(Effect.scoped),
      // Each run already plays every cut, about 20 live runners.
      { arbitrary: { runs: runsFor({ fast: 3, full: 4 }) } },
    );

it.effect.prop(
  "F9 a defect in one ending is reported, that job still ends and other stops go on",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of kinds)
        for (const action of actions)
          for (const type of ["exited", "closing", "released"]) {
            const heard: string[] = [];
            const defect = new Error("broken " + type);
            let armed = false;
            const reporter = ErrorReporter.make(({ error }) => void heard.push(error.message));
            yield* Effect.gen(function* () {
              const w = yield* world(
                draw,
                { kind, waits: [draw.wait], dies: Infinity },
                (work, stream, row) =>
                  Effect.suspend(() => {
                    if (!armed || stream !== "processes/svc" || row !== type) return work;
                    armed = false;
                    return Effect.die(defect);
                  }),
              );
              const crashed = yield* Deferred.make<void>();
              w.seen.crashed = Effect.suspend(() => {
                if (!Deferred.isDoneUnsafe(crashed)) armed = true;
                return Effect.asVoid(Deferred.succeed(crashed, undefined));
              });
              yield* w.send;
              yield* Deferred.await(crashed);
              // A wait of 0 is over at once, and a settled job would have no restart left to stop.
              if (draw.order && draw.wait > 0) yield* settle;
              const ask = job(w.to, action, id());
              expect((yield* w.submit(line(ask), "prompt", ask))._tag).toBe("ending");
              // The healthy job does not wait for the broken one.
              yield* stopHealthy(w);
              expect((yield* ends(w.ledger, w.to.name)).at(-1)?.type).toBe("released");
              expect((yield* w.submit(line(ask), "prompt", ask))._tag).toBe("ended");
              expect(armed).toBe(false);
              expect(heard).toContain(defect.message);
            }).pipe(Effect.scoped, Effect.provide(ErrorReporter.layer([reporter])));
          }
    }),
  depth,
);

it.effect.prop(
  "F9 a defect while reading the decisions is reported and later stops still finish",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const heard: string[] = [];
      const defect = new Error("broken read");
      let armed = false;
      const reporter = ErrorReporter.make(({ error }) => void heard.push(error.message));
      yield* Effect.gen(function* () {
        const w = yield* world(
          draw,
          { kind: "flow", waits: [draw.wait], dies: 0 },
          (work, stream) =>
            Effect.suspend(() => {
              // Both jobs are idle, so the consumer makes the only transaction.
              if (!armed || stream !== undefined) return work;
              armed = false;
              return Effect.die(defect);
            }),
        );
        yield* settle;
        armed = true;
        if (draw.order) yield* TestClock.adjust("11 seconds");
        yield* stopHealthy(w);
        expect(armed).toBe(false);
        expect(heard).toContain(defect.message);
      }).pipe(Effect.scoped, Effect.provide(ErrorReporter.layer([reporter])));
    }),
  depth,
);

/** Waits for the run itself. */
const ran = Effect.fnUntraced(function* (w: World, runs: number) {
  for (let i = 0; i < 100 && w.seen.runs < runs; i++) yield* settle;
  expect(w.seen.runs).toBeGreaterThanOrEqual(runs);
});

it.effect.prop(
  "F9 a job whose record cannot be read holds back only its own stop, and is reported",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of kinds)
        for (const how of ["body", "row"] as const) {
          const heard: string[] = [];
          let spoiled = false;
          const reporter = ErrorReporter.make(({ error }) => void heard.push(error.message));
          yield* Effect.gen(function* () {
            const crash = { kind, waits: [draw.wait], dies: 0 };
            const w = yield* world(draw, crash, undefined, false, (stream) =>
              spoiled && stream === "processes/svc" ? how : undefined,
            );
            yield* settle;
            spoiled = true;
            const ask = job(w.to, draw.order ? "stop" : "kill", id());
            expect((yield* w.submit(line(ask), "prompt", ask))._tag).toBe("ending");
            yield* stopHealthy(w);
            // The report names the job and the record.
            expect(
              heard.some((text) => text.includes(w.to.id) && text.includes("os/endings")),
            ).toBe(true);
            expect((yield* w.rows).at(-1)?.type).toBe("stopping");
            spoiled = false;
            expect((yield* ends(w.ledger, w.to.name)).at(-1)?.type).toBe("released");
          }).pipe(Effect.scoped, Effect.provide(ErrorReporter.layer([reporter])));
        }
    }),
  depth,
);

it.effect.prop(
  "F9 a job whose record cannot be read at its restart is reported, and restarts once it can be read",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of kinds)
        for (const how of ["body", "row"] as const) {
          const heard: string[] = [];
          let spoiled = false;
          const reporter = ErrorReporter.make(({ error }) => void heard.push(error.message));
          yield* Effect.gen(function* () {
            const crash = { kind, waits: [draw.wait], dies: 1 };
            const w = yield* world(draw, crash, undefined, false, (stream) =>
              spoiled && stream === "processes/svc" ? how : undefined,
            );
            w.seen.crashed = Effect.sync(() => {
              spoiled = true;
            });
            yield* w.send;
            yield* ran(w, 1);
            yield* settle;
            yield* TestClock.adjust(draw.wait);
            yield* settle;
            expect(w.seen.runs).toBe(1);
            // The report names the job and the record.
            expect(
              heard.some((text) => text.includes(w.to.id) && text.includes("processes/svc")),
            ).toBe(true);
            spoiled = false;
            yield* TestClock.adjust("10 seconds");
            yield* ran(w, 2);
            yield* settle;
            expect(w.seen.runs).toBe(2);
          }).pipe(Effect.scoped, Effect.provide(ErrorReporter.layer([reporter])));
        }
    }),
  depth,
);

/** The two writes of a new life: its admission, then its ready fact, lost or kept with no reply. */
const writes = [
  ["os/lives", "admitted", "lost"],
  ["processes/svc", "started", "lost"],
  ["processes/svc", "started", "kept"],
] as const;
/** The writes that save a crash. A restart needs them too, and `"wait"` is an outage that starts while the restart waits. */
const crashes = [
  ["processes/svc", "exited", "lost"],
  ["processes/svc", "exited", "kept"],
  ["processes/svc", "owed", "lost"],
  ["processes/svc", "owed", "kept"],
  ["processes/svc", "wait", "lost"],
] as const;
/** Storage is out from one of those writes on, until it is mended. */
const outage = ([stream, type, how]: (typeof writes | typeof crashes)[number]) => {
  const state = { armed: false, down: false };
  const around: Parameters<typeof watched>[1] = (work, at, row) =>
    Effect.suspend(() => {
      const out = Effect.fail(new StorageFailed({ cause: Redacted.make("outage") }) as never);
      if (state.down) return out;
      if (!state.armed || at !== stream || row !== type) return work;
      state.down = true;
      return how === "kept" ? Effect.andThen(work, out) : out;
    });
  const spoil: Parameters<typeof watched>[3] = (at, row) => {
    if (!state.armed || at !== stream || row !== type) return undefined;
    state.down = true;
    return "outage";
  };
  return { state, around, spoil };
};
it.effect.prop(
  "F9 an outage while a reopened job writes its new life fails the open, and the next open runs its work",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of kinds)
        for (const write of writes) {
          const { state, around, spoil } = outage(write);
          const w = yield* world(draw, { kind, waits: [draw.wait], dies: 0 }, around, false, spoil);
          yield* settle;
          state.armed = true;
          expect(Exit.isFailure(yield* Effect.exit(w.reopen))).toBe(true);
          expect(state.down).toBe(true);
          state.armed = state.down = false;
          yield* w.reopenWith(Effect.andThen(w.send, ran(w, 1)));
        }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F9 an outage from a crash to its new life ends no job: it runs its work once storage is back",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of kinds)
        for (const write of [...crashes, ...writes]) {
          const { state, around, spoil } = outage(write);
          const w = yield* world(draw, { kind, waits: [draw.wait], dies: 1 }, around, false, spoil);
          w.seen.crashed = Effect.sync(() => {
            state.armed = true;
          });
          yield* w.send;
          yield* ran(w, 1);
          yield* settle;
          if (write[1] === "wait") state.down = true;
          yield* TestClock.adjust(draw.wait);
          for (let i = 0; i < 100 && !state.down; i++) yield* settle;
          expect(state.down).toBe(true);
          if (draw.order) yield* TestClock.adjust("1 minute");
          state.armed = state.down = false;
          yield* TestClock.adjust("10 seconds");
          // The step that crashed runs before the ready write, so it may have run already.
          yield* ran(w, 2);
          yield* w.sendAgain;
          yield* ran(w, 3);
          expect(w.seen.runs).toBe(3);
          const rows = yield* w.rows;
          // The same restart goes on. The outage costs it neither a life nor a wait.
          const exits = rows.filter((row) => row.type === "exited").length;
          // A flow writes its crash once and restarts without it, so an outage may lose that row.
          expect(exits === 1 || (kind === "flow" && exits === 0)).toBe(true);
          expect(rows.filter((row) => row.type === "started")).toHaveLength(2);
        }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F9 an outage at any Ledger call from a crash to its new life is reported once and ends no job",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of kinds)
        for (let cut = 1 + (draw.word % 3); cut <= 45; cut += 3) {
          const heard: string[] = [];
          const reporter = ErrorReporter.make(({ error }) => void heard.push(error.message));
          let calls: number | undefined;
          let down = false;
          const around: Parameters<typeof watched>[1] = (work) =>
            Effect.suspend(() => {
              if (calls !== undefined && ++calls === cut) down = true;
              return down
                ? Effect.fail(new StorageFailed({ cause: Redacted.make("outage") }) as never)
                : work;
            });
          yield* Effect.gen(function* () {
            const w = yield* world(draw, { kind, waits: [draw.wait], dies: 1 }, around);
            w.seen.crashed = Effect.sync(() => {
              calls = 0;
            });
            yield* w.send;
            yield* ran(w, 1);
            yield* settle;
            yield* TestClock.adjust(draw.wait);
            for (let i = 0; i < 20; i++) yield* settle;
            yield* TestClock.adjust("1 minute");
            yield* settle;
            const said = heard.filter((text) => text.includes(w.to.id) && text.includes("waits"));
            expect(said.length).toBeLessThanOrEqual(1);
            calls = undefined;
            down = false;
            yield* TestClock.adjust("10 seconds");
            yield* ran(w, 2);
            yield* w.sendAgain;
            const runs = w.seen.runs;
            yield* ran(w, runs + 1);
          }).pipe(Effect.scoped, Effect.provide(ErrorReporter.layer([reporter])));
        }
    }),
  depth,
);

it.effect.prop(
  "F9 each outage that holds a job back is reported, also after the job went on",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of kinds)
        for (const write of writes) {
          const heard: string[] = [];
          const reporter = ErrorReporter.make(({ error }) => void heard.push(error.message));
          yield* Effect.gen(function* () {
            const { state, around, spoil } = outage(write);
            const crash = { kind, waits: [draw.wait, draw.wait], dies: 0 };
            const w = yield* world(draw, crash, around, false, spoil);
            w.seen.crashed = Effect.sync(() => {
              state.armed = true;
            });
            for (const [at, send] of [w.send, w.sendAgain].entries()) {
              const before = w.seen.runs;
              w.seen.die = true;
              yield* send;
              yield* ran(w, before + 1);
              yield* settle;
              yield* TestClock.adjust(draw.wait);
              for (let i = 0; i < 100 && !state.down; i++) yield* settle;
              yield* TestClock.adjust("1 minute");
              yield* settle;
              const said = heard.filter((text) => text.includes(w.to.id));
              expect(said).toHaveLength(at + 1);
              state.armed = state.down = false;
              yield* TestClock.adjust("10 seconds");
              yield* ran(w, before + 2);
              yield* settle;
            }
          }).pipe(Effect.scoped, Effect.provide(ErrorReporter.layer([reporter])));
        }
    }),
  depth,
);

it.effect.prop(
  "F9 a job that cannot read its journal runs no step, and goes on 10 seconds after an hour of that",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of kinds) {
        let out = false;
        let tries = 0;
        const around: Parameters<typeof watched>[1] = (work, stream) =>
          Effect.suspend(() => {
            if (!out || !stream?.startsWith("journal/svc")) return work;
            tries++;
            return Effect.fail(new StorageFailed({ cause: Redacted.make("outage") }) as never);
          });
        const w = yield* world(draw, { kind, waits: [draw.wait], dies: 1 }, around);
        // The life that crashed is ending by now, so only the next one meets the outage.
        w.seen.crashed = Effect.sync(() => {
          out = true;
        });
        yield* w.send;
        yield* ran(w, 1);
        yield* settle;
        yield* TestClock.adjust(draw.wait);
        for (let i = 0; i < 60; i++) {
          yield* settle;
          yield* TestClock.adjust("1 minute");
        }
        expect(tries).toBeGreaterThan(60);
        expect(w.seen.runs).toBe(1);
        out = false;
        yield* TestClock.adjust("10 seconds");
        yield* ran(w, 2);
        yield* w.sendAgain;
        yield* ran(w, 3);
        yield* settle;
        expect(w.seen.runs).toBe(3);
      }
    }).pipe(Effect.scoped),
  depth,
);

for (const kind of kinds)
  it.effect.prop(
    `F9 a ${kind} step whose result cannot be saved is not repeated without limit, and the job goes on after it`,
    cases,
    (draw) =>
      Effect.gen(function* () {
        let full = false;
        // Reads work. The journal takes no write, as on a full disk.
        const around: Parameters<typeof watched>[1] = (work, stream, type) =>
          Effect.suspend(() =>
            full && type !== undefined && stream?.startsWith("journal/svc")
              ? Effect.fail(new StorageFailed({ cause: Redacted.make("full") }) as never)
              : work,
          );
        const w = yield* world(draw, { kind, waits: [draw.wait, draw.wait], dies: 1 }, around);
        w.seen.crashed = Effect.sync(() => {
          full = true;
        });
        yield* w.send;
        yield* ran(w, 1);
        for (let i = 0; i < 60; i++) {
          yield* settle;
          yield* TestClock.adjust("1 minute");
        }
        // Every run repeats the outside work of the step. Waits of 10, 20, 40 seconds and so on
        // leave room for 9 repeats in an hour, after the first run.
        expect(w.seen.runs).toBeLessThanOrEqual(10);
        const hour = Effect.gen(function* () {
          const before = w.seen.runs;
          yield* TestClock.adjust("1 hour");
          for (let i = 0; i < 5; i++) yield* settle;
          return w.seen.runs - before;
        });
        // The wait grows to one hour and no further.
        yield* hour;
        for (let i = 0; i < 5; i++) expect(yield* hour).toBe(1);
        full = false;
        const runs = w.seen.runs;
        yield* TestClock.adjust("1 hour");
        yield* ran(w, runs + 1);
        // Once the job is ready again, a new failure starts over at 10 seconds.
        w.seen.die = true;
        yield* w.sendAgain;
        yield* ran(w, runs + 2);
        yield* settle;
        yield* TestClock.adjust(draw.wait);
        yield* settle;
        for (const wait of ["10 seconds", "20 seconds"] as const) {
          yield* TestClock.adjust(wait);
          yield* settle;
        }
        expect(w.seen.runs).toBe(runs + 5);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "F9 with no stop each restart keeps its wait and count, and a job out of restarts keeps its hold",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of kinds)
        for (const exhausted of [false, true]) {
          const waits = Array.from({ length: 1 + (draw.word % 4) }, (_, i) => draw.wait + i);
          const dies = exhausted ? Infinity : waits.length;
          const w = yield* world(draw, { kind, waits, dies });
          yield* w.send;
          for (const wait of waits) {
            yield* settle;
            yield* TestClock.adjust(wait);
          }
          yield* settle;
          yield* TestClock.adjust("1 minute");
          yield* settle;
          const [first = 0] = w.seen.at;
          let due = 0;
          expect(w.seen.at.map((at) => at - first)).toEqual([0, ...waits.map((ms) => (due += ms))]);
          const rows = yield* w.rows;
          const count = (type: string) => rows.filter((row) => row.type === type).length;
          expect(count("started")).toBe(waits.length + 1);
          expect(count("owed")).toBe(waits.length);
          expect(count("exited")).toBe(dies === Infinity ? waits.length + 1 : waits.length);
          expect(rows.at(-1)?.type).toBe(
            !exhausted ? "started" : kind === "service" ? "ended" : "released",
          );
          if (exhausted && kind === "flow") continue;
          // Held or running, the job keeps its name until a stop.
          const ask = job(w.to, draw.order ? "stop" : "kill", id());
          expect((yield* w.submit(line(ask), "prompt", ask))._tag).toBe("ending");
          expect((yield* ends(w.ledger, w.to.name)).at(-1)?.type).toBe("released");
          expect(w.seen.runs).toBe(waits.length + 1);
        }
    }).pipe(Effect.scoped),
  depth,
);
