import { expect, it } from "@effect/vitest";
import { Process, Program, State, Tool } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Clock, DateTime, Deferred, Duration, Effect, Queue, Schema } from "effect";
import { TestClock } from "effect/testing";

import { inputs, slots, world } from "./Bindings.test-support.ts";
import { Script } from "./index.ts";
import { version } from "./Pack.test-support.ts";
import { lab } from "./Pause.test-support.ts";
import { scriptStart } from "./Script.ts";
import { Launch } from "./ScriptRunner.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

type World = Effect.Success<ReturnType<typeof world>>;
type Job = { readonly name: string; readonly id: string };
const wait = Duration.seconds(30);
const recheck = Duration.seconds(8);
const deadline = Duration.toMillis(wait);
const times = { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) }, timeout: 240_000 };
const guarded = { wait, recheck, guarded: true } as const;

/** Real time, for a job that should have moved and did not, or for one that must not move. */
const pause = (millis = 10_000) =>
  Effect.promise(() => new Promise<void>((done) => setTimeout(done, millis)));
const outcome = (f: World, total: number, name = f.job) =>
  Effect.raceFirst(
    Effect.as(f.called(total), "answered"),
    Effect.raceFirst(Effect.as(f.released(name), "ended"), Effect.as(pause(), "stuck")),
  );
const journal = (f: World, to: Job) => read(f.ledger, "journal/" + to.name + "#" + to.id);
const expired = (f: World, to: Job) =>
  Effect.map(journal(f, to), (rows) => JSON.stringify(rows).includes('"class":"BindingExpired"'));
const leafOf = (draw: { order: boolean }) => (draw.order ? ("i1" as const) : ("i2" as const));

/** A started job, its nested runners settled. */
const started = Effect.fnUntraced(function* (f: World) {
  const svc = yield* f.start("svc");
  const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
  const runners: Array<Job> = [];
  for (const slot of [slots.i1, slots.i2]) {
    const inner = yield* f.child(job.step(slot));
    yield* f.child(Script.childName(inner.id!, 0));
    runners.push({ name: job.step(slot), id: inner.id! });
  }
  return { svc, job, runners };
});
/** A started job that waits for `svc` with this sender's one input held. */
const waiting = Effect.fnUntraced(function* (
  f: World,
  leaf: "i1" | "i2",
  by: "guest" | "owner" = "guest",
) {
  const { svc, job } = yield* started(f);
  yield* f.stop(svc.name);
  yield* job.submit({ _tag: inputs[leaf], data: { n: 1 } }, by);
  yield* f.blocked(job.to, 1);
  return { svc, job };
});

// O19. Plant: leave the last turn's actions in a waiting job, and the runner sends them again for a sender who may not send.
it.effect.prop(
  "O19 property: a job whose sender is revoked while it waits still ends with BindingExpired at its deadline, with and without the installed guard, and no call reaches the replacement",
  draws,
  (draw) =>
    Effect.forEach(
      [guarded, { wait, recheck, owned: true }],
      (options) =>
        Effect.gen(function* () {
          const f = yield* world(draw, options);
          const { job } = yield* waiting(f, leafOf(draw));
          yield* f.start("svc");
          yield* f.revoke;
          // To the deadline itself, between two rechecks: only its own timer can end the job now.
          yield* TestClock.adjust(deadline);
          expect(yield* outcome(f, 1)).toBe("ended");
          expect(yield* expired(f, job.to)).toBe(true);
          expect(f.calls).toEqual([]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

/** Pause `job`, let the clock pass while a replacement serves, then resume. `waits` is the runner that waits: the job or a step below it. */
const held = Effect.fnUntraced(function* (
  f: World,
  job: Effect.Success<ReturnType<typeof started>>["job"],
  waits: Job,
  when: "before" | "at" | "after",
) {
  yield* f.hold(job.to, "pause");
  yield* f.start("svc");
  const count = Effect.map(journal(f, waits), (rows) => rows.length);
  const rows = yield* count;
  yield* TestClock.adjust({ before: deadline - 1, at: deadline, after: deadline * 3 }[when]);
  yield* pause(200);
  // Whatever its timers say, a held job runs no step.
  expect(yield* count, when).toBe(rows);
  expect(f.calls).toEqual([]);
  yield* f.hold(job.to, "resume");
  expect(yield* outcome(f, 1, waits.name as typeof f.job), when).toBe(
    when === "before" ? "answered" : "ended",
  );
  yield* pause(200);
  expect(f.calls.map((c) => c.n)).toEqual(when === "before" ? [1] : []);
  expect(yield* expired(f, waits)).toBe(when !== "before");
});

// O20. Plant: on resume, look for a provider before the deadline, and a job held past it calls the replacement.
it.effect.prop(
  "O20 property: a pause does not move a wait's deadline: resumed before it the job resumes its wait and calls once, resumed at or after it the job ends with BindingExpired though a replacement serves",
  draws,
  (draw) =>
    Effect.forEach(
      ["before", "at", "after"] as const,
      (when) =>
        Effect.gen(function* () {
          const f = yield* world(draw, guarded);
          const { job } = yield* waiting(f, leafOf(draw));
          yield* held(f, job, job.to, when);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// O21. Plant: the same as O20's, in a runner whose own job is not the one paused.
it.effect.prop(
  "O21 property: a pause on the parent job holds a step that waits below it, and does not move the deadline",
  draws,
  (draw) =>
    Effect.forEach(
      ["before", "at", "after"] as const,
      (when) =>
        Effect.gen(function* () {
          const leaf = leafOf(draw);
          let cut: (name: string) => Effect.Effect<void> = () => Effect.void;
          const f = yield* world(draw, { ...guarded, beforeDispatch: (name) => cut(name) });
          const { svc, job, runners } = yield* started(f);
          // The job's own check passes; the provider goes away before the nested runner reads its input.
          let pending = true;
          cut = (name) => {
            if (!pending || name !== job.step(slots[leaf])) return Effect.void;
            pending = false;
            return Effect.orDie(f.stop(svc.name));
          };
          yield* job.submit({ _tag: inputs[leaf], data: { n: 1 } });
          const waits = runners[leaf === "i1" ? 0 : 1]!;
          yield* f.blocked(waits, 1);
          yield* held(f, job, waits, when);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// O22. Plant: set the recheck again on every input, and it carries the second sender's authority.
it.effect.prop(
  "O22 property: a wait goes on for the sender who started it when another sender's input arrives and that sender loses access",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, guarded);
      const leaf = leafOf(draw);
      const { job } = yield* waiting(f, leaf, "owner");
      yield* job.submit({ _tag: inputs[leaf], data: { n: 2 } }, "guest");
      yield* f.blocked(job.to, 2);
      yield* f.start("svc");
      yield* f.revoke;
      yield* TestClock.adjust(deadline - 1);
      expect(yield* outcome(f, 1)).toBe("answered");
      expect(f.calls.map((c) => c.n)).toEqual([1]);
    }).pipe(Effect.scoped),
  times,
);

// O23. Plant: keep the first wait's deadline timer for the second wait.
it.effect.prop(
  "O23 property: a second wait ends at the job's deadline when the sender of the first one has lost access",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, guarded);
      const leaf = leafOf(draw);
      const { job } = yield* waiting(f, leaf);
      const next = yield* f.start("svc");
      yield* TestClock.adjust(recheck);
      yield* f.called(1);
      yield* f.revoke;
      yield* f.stop(next.name);
      yield* job.submit({ _tag: inputs[leaf], data: { n: 2 } }, "owner");
      yield* f.blocked(job.to, 1);
      // To the deadline itself, between two rechecks: only its own timer can end the job now.
      yield* TestClock.adjust(deadline - Duration.toMillis(recheck));
      expect(yield* outcome(f, 2)).toBe("ended");
      expect(yield* expired(f, job.to)).toBe(true);
    }).pipe(Effect.scoped),
  times,
);

/** A guarded job whose leaf waits inside its call: its provider left after the nested runner's check. */
const inCall = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  leaf: "call" | "deferred",
) {
  let cut: (name: string) => Effect.Effect<void> = () => Effect.void;
  const f = yield* world(draw, { ...guarded, leaf, beforeDispatch: (name) => cut(name) });
  const { svc, job, runners } = yield* started(f);
  const at = leafOf(draw);
  const target = Script.childName(runners[at === "i1" ? 0 : 1]!.id as typeof Process.Id.Type, 0);
  cut = (name) => {
    if (name !== target) return Effect.void;
    cut = () => Effect.void;
    return Effect.orDie(f.stop(svc.name));
  };
  yield* job.submit({ _tag: inputs[at], data: { n: draw.word } });
  /** Let the call look again until `ready`, or for `turns` tries' time. */
  const pass = Effect.fnUntraced(function* (turns: number, ready: () => boolean = () => false) {
    for (let i = 0; i < turns && !ready(); i++) {
      yield* pause(10);
      yield* TestClock.adjust("5 seconds");
    }
    yield* pause(50);
  });
  yield* pass(100, () => f.looks() >= 2);
  expect(f.looks()).toBeGreaterThanOrEqual(2);
  return { f, job, pass };
});

// O24. Plant: look for the provider again without asking the guard first.
it.effect.prop(
  "O24 property: a paused job whose provider is away looks for none and makes no call until it is resumed, then exactly one, from a deferred tool as from a plain call",
  draws,
  (draw) =>
    Effect.forEach(
      ["call", "deferred"] as const,
      (leaf) =>
        Effect.gen(function* () {
          const { f, job, pass } = yield* inCall(draw, leaf);
          yield* f.hold(job.to, "pause");
          yield* pause(100);
          const before = f.looks();
          yield* f.start("svc");
          yield* pass(10);
          expect({ leaf, looks: f.looks(), calls: f.calls }).toEqual({
            leaf,
            looks: before,
            calls: [],
          });
          yield* f.hold(job.to, "resume");
          yield* pass(200, () => f.calls.length > 0);
          yield* pass(5);
          expect({ looks: f.looks(), calls: f.calls.map((c) => c.n) }).toEqual({
            looks: before + 1,
            calls: [draw.word],
          });
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// O35. Plant: go on looking when the guard refuses, and the replacement is called for a sender who may not use the job.
it.effect.prop(
  "O35 property: a sender who lost access while a call waited for its provider is refused before the next try, and no call reaches the replacement",
  draws,
  (draw) =>
    Effect.forEach(
      ["call", "deferred"] as const,
      (leaf) =>
        Effect.gen(function* () {
          const { f, pass } = yield* inCall(draw, leaf);
          yield* f.revoke;
          yield* f.start("svc");
          yield* pass(10);
          expect(yield* Effect.raceFirst(f.failure, Effect.as(pause(), "no refusal"))).toBe(
            "HandoffDenied",
          );
          expect(f.calls).toEqual([]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// O36. Plant: run a saved hand-off again without the delivery it belongs to, and the provider's check meets no sender.
it.effect.prop(
  "O36 property: a deferred hand-off sent again after a restart reaches its provider for the same sender",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { ...guarded, leaf: "deferred" });
      const { svc, job } = yield* started(f);
      yield* job.submit({ _tag: inputs[leafOf(draw)], data: { n: draw.word } });
      yield* f.called(1);
      yield* pause(200);
      yield* f.restart;
      expect(yield* outcome(f, 2)).toBe("answered");
      const one = { to: svc.name, id: svc.id, n: draw.word };
      expect(f.calls).toEqual([one, one]);
    }).pipe(Effect.scoped),
  times,
);

// O25. Plant: go idle when the oldest held input's sender has lost access, and the inputs behind it are never answered.
it.effect.prop(
  "O25 property: after a wait, held inputs whose sender has lost access are dropped and every other one is answered in order, with no new message",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { wait, recheck, owned: true });
      const leaf = leafOf(draw);
      const { job } = yield* waiting(f, leaf, "owner");
      const by = draw.order
        ? (["guest", "owner", "guest", "owner"] as const)
        : (["guest", "guest", "owner"] as const);
      for (const [i, sender] of by.entries()) {
        yield* job.submit({ _tag: inputs[leaf], data: { n: i + 2 } }, sender);
        yield* f.blocked(job.to, i + 2);
      }
      yield* f.start("svc");
      yield* f.revoke;
      yield* TestClock.adjust(recheck);
      const kept = [1, ...by.flatMap((sender, i) => (sender === "owner" ? [i + 2] : []))];
      expect(yield* outcome(f, kept.length)).toBe("answered");
      yield* pause(200);
      expect(f.calls.map((c) => c.n)).toEqual(kept);
    }).pipe(Effect.scoped),
  times,
);

// O26. Plant: finish when the script sources refuse a waiting job's sender, and it ends with no reason.
it.effect.prop(
  "O26 property: script sources that refuse the sender during a wait do not end the job: readable again in time it calls once, else it ends with BindingExpired at the deadline",
  draws,
  (draw) =>
    Effect.forEach(
      (["denied", "unauthenticated"] as const).flatMap((reason) =>
        [true, false].map((back) => ({ reason, back })),
      ),
      ({ reason, back }) =>
        Effect.gen(function* () {
          let closed = false;
          const f = yield* world(draw, {
            wait,
            recheck,
            refuses: () => (closed ? reason : undefined),
          });
          const { job } = yield* waiting(f, leafOf(draw));
          const due = yield* f.blocked(job.to, 1);
          yield* f.start("svc");
          closed = true;
          yield* TestClock.adjust(recheck);
          yield* f.handled(job.to, 1);
          expect(yield* f.blocked(job.to, 1)).toBe(due);
          if (back) closed = false;
          yield* TestClock.adjust(deadline - Duration.toMillis(recheck) - (back ? 1 : 0));
          expect(yield* outcome(f, 1), reason).toBe(back ? "answered" : "ended");
          expect(yield* expired(f, job.to)).toBe(!back);
          expect(f.calls.map((c) => c.n)).toEqual(back ? [1] : []);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// O27. Plant: leave the deadline timer set when the wait ends.
it.effect.prop(
  "O27 property: a wait that ended leaves none of its timers behind",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { wait, recheck });
      const { job } = yield* waiting(f, leafOf(draw));
      const due = yield* f.blocked(job.to, 1);
      yield* f.start("svc");
      yield* TestClock.adjust(recheck);
      expect(yield* outcome(f, 1)).toBe("answered");
      yield* pause(200);
      const timers = (yield* journal(f, job.to)).flatMap((row) => {
        const { record } = row.body as {
          record?: { state?: { timers?: ReadonlyArray<{ at: number }> } };
        };
        return record?.state ? [record.state.timers ?? []] : [];
      });
      // The waiting job had one at the deadline. Only the script's own is left.
      expect(timers.some((set) => set.some((timer) => timer.at === due))).toBe(true);
      expect(timers.at(-1)).toHaveLength(1);
      expect(timers.at(-1)![0]!.at).not.toBe(due);
    }).pipe(Effect.scoped),
  times,
);

/** The timers of `to` that the guard let through to a step. */
const fired = (f: World, to: Job) =>
  Effect.map(
    journal(f, to),
    (rows) =>
      rows.filter((row) => {
        const { record } = row.body as { record?: { msg?: { _tag: string; skip?: boolean } } };
        return record?.msg?._tag === "fired" && !record.msg.skip;
      }).length,
  );
/** Every send, every start of the job's steps and every provider call so far. */
const counted = Effect.fnUntraced(function* (f: World, slot: (at: number) => string) {
  const below = yield* Effect.forEach(Object.values(slots), (at) =>
    read(f.ledger, "processes/" + slot(at)),
  );
  return {
    sends: (yield* read(f.ledger, "os/sends")).length,
    starts: below.flat().filter((row) => row.type === "starting").length,
    calls: f.calls.length,
  };
});

// O28. Plant: let every timer of a script through, and its rechecks and its own timer run for a revoked sender.
it.effect.prop(
  "O28 property: under the installed guard, a script's other timers are refused for a revoked sender, and its deadline ends the wait with no start, send or call",
  draws,
  (draw) =>
    Effect.forEach(
      ["waiting", "unstarted", "idle"] as const,
      (state) =>
        Effect.gen(function* () {
          const f = yield* world(draw, guarded);
          const leaf = leafOf(draw);
          const { job } =
            state === "waiting"
              ? yield* waiting(f, leaf)
              : state === "idle"
                ? yield* started(f)
                : yield* Effect.gen(function* () {
                    const svc = yield* f.start("svc");
                    yield* f.stop(svc.name);
                    const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
                    yield* f.blocked(job.to);
                    return { job };
                  });
          if (state === "idle") {
            // Its last turn's action is saved, and sent.
            yield* job.submit({ _tag: inputs[leaf], data: { n: 1 } });
            yield* f.called(1);
          } else yield* f.start("svc");
          yield* pause(200);
          yield* f.revoke;
          const before = yield* counted(f, job.step);
          const timers = yield* fired(f, job.to);
          for (let i = 0; i < 5; i++) {
            yield* TestClock.adjust("5 seconds");
            yield* pause(60);
          }
          expect(yield* fired(f, job.to), state).toBe(timers);
          yield* TestClock.adjust(deadline);
          if (state === "idle") yield* pause(200);
          else expect(yield* outcome(f, before.calls + 1), state).toBe("ended");
          expect(yield* expired(f, job.to), state).toBe(state !== "idle");
          expect(yield* fired(f, job.to), state).toBe(timers + (state === "idle" ? 0 : 1));
          expect(yield* counted(f, job.step), state).toEqual(before);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// O29. Plants: admit the deadline timer before asking whether the job is paused, and a held job ends; count the wait again from a restart,
// and the job outlives its deadline.
it.effect.prop(
  "O29 property: with a revoked sender a restart does not move a wait's deadline, and a pause holds the wait past it; when it ends it calls nobody",
  draws,
  (draw) =>
    Effect.forEach(
      [false, true],
      (paused) =>
        Effect.gen(function* () {
          const f = yield* world(draw, guarded);
          const { job } = yield* waiting(f, leafOf(draw));
          yield* f.start("svc");
          yield* f.revoke;
          // Every other timer is refused first, so only the deadline timer is left when the pause comes.
          yield* TestClock.adjust(deadline - 1);
          yield* pause(200);
          if (paused) yield* f.hold(job.to, "pause");
          const before = yield* counted(f, job.step);
          const timers = yield* fired(f, job.to);
          if (paused) yield* TestClock.adjust(1);
          yield* pause(200);
          yield* f.restart;
          yield* pause(200);
          expect(yield* fired(f, job.to)).toBe(timers);
          expect(yield* expired(f, job.to)).toBe(false);
          if (paused) yield* f.hold(job.to, "resume");
          else yield* TestClock.adjust(1);
          expect(yield* outcome(f, 1)).toBe("ended");
          expect(yield* expired(f, job.to)).toBe(true);
          expect(yield* counted(f, job.step)).toEqual(before);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// O30. Plant: ask only whether the saved state names the timer, never which program runs, and the native one's timer is let through.
it.effect.prop(
  "O30 property: with a revoked sender a native program's timer and its tools are refused, whatever its name, start arguments and saved state look like",
  draws,
  (draw) =>
    Effect.forEach(
      [true, false],
      (flow) =>
        Effect.gen(function* () {
          const events: string[] = [];
          const seen = yield* Queue.unbounded<string>();
          const inside = yield* Deferred.make<void>();
          const go = yield* Deferred.make<void>();
          const note = (event: string) =>
            Effect.andThen(
              Effect.sync(() => events.push(event)),
              Queue.offer(seen, event),
            ).pipe(Effect.asVoid);
          const marked = State.make("binding-wait", {
            schema: Schema.Json,
            defaultValue: () => null,
          });
          const local = Tool.make("binding-clock", {
            parameters: Schema.Struct({}),
            success: Schema.Int,
            execute: () => Effect.as(note("tool"), 1),
          });
          const start = Process.startTimer as (
            ...input: readonly unknown[]
          ) => ReturnType<typeof Process.startTimer>;
          const worker = Program.make("/packs/sample/outer", { args: Launch }).pipe(
            Program.inputs(Schema.Union([Schema.Int, Process.Timeout]), function* (value) {
              if (typeof value !== "number") return yield* note("timer");
              if (value < 0) return yield* note("probe");
              if (value === 0) {
                yield* Deferred.succeed(inside, undefined);
                yield* Deferred.await(go);
                yield* local({});
                return;
              }
              const at = (yield* Clock.currentTimeMillis) + 5;
              const ref = yield* start(DateTime.makeUnsafe(at), true, { host: true });
              // Everything a script's own wait saves, and more.
              yield* marked.set({
                waiting: true,
                deadline: at,
                ends: ref,
                recheck: ref,
                asker: {},
                held: [],
                host: true,
              });
              yield* note("set");
            }),
          );
          const f = yield* lab(draw, [worker]);
          const host = yield* f.connect([f.host]);
          const registry = yield* host.open;
          const launch = Schema.decodeUnknownSync(Launch)({
            registration: "/packs/sample/outer",
            version: version(1),
            source: "x",
            interpreter: { registration: "kalfa/script", version: version(2) },
            owned: [],
            name: "outer",
            room: "public",
            args: {},
            selections: [],
            borrowed: [],
          });
          const open = Effect.fnUntraced(function* (at: string) {
            const name = Process.Name.make(at);
            const answer = yield* registry.start(
              {
                program: worker,
                name,
                room: "public",
                role: "flow",
                args: { ...launch, name },
              },
              { id: at, root: f.root, caller: { name: "root", pid: Process.Pid.make("root") } },
            );
            if (answer._tag !== "started" || !answer.id)
              return yield* Effect.die(new Error("not started"));
            return { name, id: answer.id, room: "public", computer: f.computer };
          });
          const timed = yield* open(flow ? "flow/a" : "a");
          const tooled = yield* open(flow ? "flow/b" : "b");
          yield* f.send(timed, "set", 1);
          expect(yield* Queue.take(seen)).toBe("set");
          yield* f.send(tooled, "tool", 0);
          yield* Deferred.await(inside);
          yield* f.revoke;
          yield* Deferred.succeed(go, undefined);
          yield* TestClock.adjust("1 minute");
          yield* pause(200);
          yield* host.send(timed, "probe", -1);
          expect(yield* Queue.take(seen)).toBe("probe");
          expect(events).toEqual(["set", "probe"]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// O31. Plants: compare only the deadline, only the timer, or not whether the job still waits, or trust the timer the message names, and a timer the wait did not set, an early one
// or an earlier wait's is let through.
it.effect.prop(
  "O31 property: for a revoked sender the guard lets through only the saved wait's own timer at or past its deadline: an early one, an earlier wait's, a recheck or a timer the wait did not set changes nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, guarded);
      const leaf = leafOf(draw);
      const { job } = yield* waiting(f, leaf);
      type Saved = { deadline: number; ends: string; recheck: string; asker: Program.Metadata };
      const wait = (states: Record<string, Schema.Json>) =>
        states["binding-wait"] as unknown as Saved;
      const first = yield* f.states(job.to);
      const next = yield* f.start("svc");
      yield* TestClock.adjust(recheck);
      yield* f.called(1);
      const between = yield* f.states(job.to);
      yield* f.stop(next.name);
      yield* job.submit({ _tag: inputs[leaf], data: { n: 2 } });
      yield* f.blocked(job.to, 1);
      const second = yield* f.states(job.to);
      const { deadline: over, ends, asker: metadata, recheck: again } = wait(second);
      const old = wait(first);
      // One deadline for the whole job, so only the timer itself tells the waits apart.
      expect(old.deadline).toBe(over);
      expect(old.ends).not.toBe(ends);
      yield* f.revoke;
      const clock = yield* Clock.Clock;
      const runner = f.plan.programs.find((program) => scriptStart(program)?.spec === f.plan.spec);
      const other = f.plan.programs.find((program) => !scriptStart(program));
      const ask = (
        ref: string,
        states: Record<string, Schema.Json> | undefined,
        now = over,
        program = runner,
        said = ref,
      ) =>
        f.guard
          .forJob(job.to, Effect.void, program)
          .input({
            id: Program.DeliveryId.make("timer:" + said),
            metadata,
            message: { _tag: "timeout", ref: said, at: new Date(over).toISOString() },
            ...(states ? { due: { ref, states } } : {}),
          })
          .pipe(
            Effect.provideService(
              Clock.Clock,
              Object.create(clock, { currentTimeMillis: { value: Effect.succeed(now) } }),
            ),
          );
      expect(yield* ask(ends, second)).toBe(true);
      expect(yield* ask(ends, second, over + 1)).toBe(true);
      const refused = {
        early: ask(ends, second, over - 1),
        earlier: ask(old.ends, second),
        ended: ask(old.ends, between),
        recheck: ask(again, second),
        unset: ask(crypto.randomUUID(), second),
        none: ask(ends, {}),
        // The same wait in a program the host did not install as a script, and the words of a message alone.
        other: ask(ends, second, over, other),
        words: ask(ends, undefined),
        // The message names the wait's own timer, but the timer that is due is another one.
        named: ask(again, second, over, runner, ends),
      };
      for (const [name, answer] of Object.entries(refused)) expect(yield* answer, name).toBe(false);
      // The guard answers and changes nothing: the job still waits for the same deadline.
      expect(yield* f.states(job.to)).toEqual(second);
    }).pipe(Effect.scoped),
  times,
);

// O38. Plant: go on waiting when the wait's own timer comes before the deadline by the clock, and with that timer spent the job never ends.
it.effect.prop(
  "O38 property: when the clock falls back while a job is held at its deadline, the resumed job still ends at that deadline, not before it and with no call, also across a restart",
  draws,
  (draw) =>
    Effect.forEach(
      [false, true],
      (restart) =>
        Effect.gen(function* () {
          const f = yield* world(draw, guarded);
          const { job } = yield* waiting(f, leafOf(draw));
          const over = yield* f.blocked(job.to, 1);
          yield* f.revoke;
          yield* TestClock.setTime(over - 1);
          yield* pause(200);
          yield* f.hold(job.to, "pause");
          // The wait's own timer comes at the deadline and is held by the pause. Then the clock is set back.
          yield* TestClock.setTime(over);
          yield* pause(200);
          const back = over - 1000 * (1 + (draw.word % 5));
          yield* TestClock.setTime(back);
          yield* f.hold(job.to, "resume");
          yield* pause(300);
          if (restart) {
            yield* f.restart;
            yield* pause(300);
          }
          yield* TestClock.setTime(over - 1);
          yield* pause(200);
          expect(yield* expired(f, job.to), "before the deadline").toBe(false);
          yield* TestClock.setTime(over);
          expect(yield* outcome(f, 1)).toBe("ended");
          expect(yield* expired(f, job.to)).toBe(true);
          expect(f.calls).toEqual([]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);
