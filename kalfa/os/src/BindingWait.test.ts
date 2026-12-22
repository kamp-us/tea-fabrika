import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Queue,
  Result,
  Schema,
  type Scope,
} from "effect";
import { TestClock } from "effect/testing";

import { blank, endedAs, inputs, room, served, slots, world } from "./Bindings.test-support.ts";
import { Script } from "./index.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

type World = Effect.Success<ReturnType<typeof world>>;
const wait = Duration.seconds(30);
const recheck = Duration.seconds(8);
const deadline = Duration.toMillis(wait);
const bit = Arbitrary.schema(Schema.Boolean);
const times = { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) }, timeout: 240_000 };

/** Whether this metadata was stamped for the project's owner, the second sender. */
const byOwner = (metadata: Program.Metadata, f: Pick<World, "owner">) =>
  JSON.stringify(metadata).includes(JSON.stringify(f.owner));

/**
 * A job that waits for `svc` with one input held. `active` says whether its steps started before the provider left; without it
 * the job blocks on its first message, before it has any saved script state.
 */
const waiting = Effect.fnUntraced(function* (
  f: World,
  leaf: "i1" | "i2",
  active: boolean,
  by: "guest" | "owner" = "guest",
  at = room,
) {
  const svc = yield* f.start("svc", true, at);
  if (!active) yield* f.stop(svc.name);
  const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
  if (active) {
    for (const slot of [slots.i1, slots.i2]) {
      const inner = yield* f.child(job.step(slot));
      yield* f.child(Script.childName(inner.id!, 0));
    }
    yield* f.stop(svc.name);
  }
  yield* job.submit({ _tag: inputs[leaf], data: { n: 1 } }, by);
  const ends = yield* f.blocked(job.to, 1);
  return { job, ends };
});
/** Real time, for a job that should have moved and did not. A passing run never waits for it. */
const pause = (millis = 10_000) =>
  Effect.promise(() => new Promise<void>((done) => setTimeout(done, millis)));
/** Wait until the job's calls reach `total`, or answer how it failed to: its end, or no movement at all. */
const answered = (f: World, total: number) =>
  Effect.raceFirst(
    Effect.as(f.called(total), "answered"),
    Effect.raceFirst(Effect.as(f.released(f.job), "ended"), Effect.as(pause(), "stuck")),
  );
/** Move the clock far past the deadline. The job must end there, for this reason. */
const expired = Effect.fnUntraced(function* (
  f: World,
  to: { readonly name: string; readonly id: string },
) {
  yield* TestClock.adjust(deadline * 3);
  const answer = yield* Effect.raceFirst(
    Effect.as(f.released(f.job), "ended"),
    Effect.as(pause(), "still running past its deadline"),
  );
  expect(answer).toBe("ended");
  expect(yield* endedAs(f, to, "BindingExpired")).toBe(true);
});
/** Move the clock far past the deadline and send one more input. The job still runs and answered each input once. */
const alive = Effect.fnUntraced(function* (
  f: World,
  submit: (message: Schema.Json) => Effect.Effect<unknown, unknown>,
  leaf: "i1" | "i2",
  before: readonly number[],
) {
  yield* TestClock.adjust(deadline * 3);
  yield* submit({ _tag: inputs[leaf], data: { n: 9 } });
  expect(yield* answered(f, before.length + 1)).toBe("answered");
  expect(f.calls.map((c) => c.n)).toEqual([...before, 9]);
});

// O11. Plant: check the sender's access before the deadline for the wait's own timers, and the ending half is red; leave the
// recheck unset when access is refused, and the returning half is red; end the job when the provider's room is refused, and a drawn
// far provider is red.
it.effect.prop(
  "O11 property: a job whose sender lost access while it waits still ends with BindingExpired at its deadline, and one whose sender got access back in time resumes once",
  { ...draws, active: bit, far: bit },
  ({ active, far, ...draw }) =>
    Effect.forEach(
      // `gone`: access never returns, though a serving replacement is there. `back`: it returns after a recheck.
      ["gone", "back"] as const,
      (kind) =>
        Effect.scoped(
          Effect.gen(function* () {
            let refused = 0;
            let allowed = true;
            // What is lost: the job's own room, or the provider's in another room.
            const place = far ? "elsewhere" : room;
            const f = yield* world(draw, {
              wait,
              recheck,
              verify: (_, at) => {
                if (at !== place) return undefined;
                if (allowed) return true;
                refused++;
                return false;
              },
            });
            const leaf = draw.order ? ("i1" as const) : ("i2" as const);
            const { job } = yield* waiting(f, leaf, active, "guest", place);
            allowed = false;
            yield* f.start("svc", true, place);
            yield* TestClock.adjust(recheck);
            // The recheck was refused and its step is saved, so the next one is set.
            yield* f.handled(job.to, 1);
            expect(refused).toBeGreaterThan(0);
            if (kind === "back") {
              allowed = true;
              yield* TestClock.adjust(recheck);
              expect(yield* answered(f, 1)).toBe("answered");
              yield* alive(f, job.submit, leaf, [1]);
            } else {
              yield* expired(f, job.to);
              expect(f.calls).toEqual([]);
            }
          }),
        ),
      { discard: true },
    ),
  times,
);

// O12. Plants: leave the recheck unset when a read fails, and both halves are red; let the failure be a defect before the first
// activation, and the half that has not started is red.
it.effect.prop(
  "O12 property: one failed read during a recheck, before or after the first activation, neither ends the wait nor moves its deadline: a serving replacement in time resumes it once, and none ends it with BindingExpired",
  { ...draws, after: Arbitrary.schema(Schema.Literals([0, 1])) },
  ({ after, ...draw }) =>
    Effect.forEach(
      [true, false].flatMap((active) => [true, false].map((serves) => ({ active, serves }))),
      ({ active, serves }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const f = yield* world(draw, { wait, recheck });
            const leaf = draw.order ? ("i1" as const) : ("i2" as const);
            const { job, ends } = yield* waiting(f, leaf, active);
            // Past the time of an active script's own look, so only the wait's recheck is left to resume the job.
            yield* TestClock.adjust(Duration.seconds(12));
            yield* f.handled(job.to, 1);
            yield* f.fail(job.to.id, after);
            yield* TestClock.adjust(recheck);
            yield* Effect.raceFirst(f.failed(job.to), pause());
            if (serves) {
              yield* f.start("svc");
              yield* TestClock.adjust(recheck);
              expect(yield* answered(f, 1), active ? "active" : "not started").toBe("answered");
              yield* alive(f, job.submit, leaf, [1]);
            } else {
              yield* expired(f, job.to);
              expect(f.calls).toEqual([]);
            }
            const rows = yield* read(f.ledger, "os/binding-deadlines");
            expect(rows.map((r) => r.body)).toEqual([{ deadline: ends }]);
          }),
        ),
      { discard: true },
    ),
  times,
);

// O13. Plant: keep the first wait's sender when the job resumes, and both halves are red.
it.effect.prop(
  "O13 property: each wait acts for the sender whose input started it, not for the sender of an earlier wait",
  { ...draws, active: bit },
  ({ active, ...draw }) =>
    Effect.forEach(
      ["first", "second"] as const,
      (lost) =>
        Effect.scoped(
          Effect.gen(function* () {
            const [one, two] = draw.order
              ? (["guest", "owner"] as const)
              : (["owner", "guest"] as const);
            const loser = lost === "first" ? one : two;
            let cut = false;
            let refused = 0;
            const f = yield* world(draw, {
              wait,
              recheck,
              verify: (metadata) => {
                if (!cut || byOwner(metadata, f) !== (loser === "owner")) return undefined;
                refused++;
                return false;
              },
            });
            const leaf = draw.order ? ("i1" as const) : ("i2" as const);
            // The launch itself is the guest's, so a job that has not started yet waits for the guest.
            const { job } = yield* waiting(f, leaf, active || one === "owner", one);
            const svc = yield* f.start("svc");
            yield* TestClock.adjust(recheck);
            expect(yield* answered(f, 1)).toBe("answered");
            yield* f.stop(svc.name);
            yield* job.submit({ _tag: inputs[leaf], data: { n: 2 } }, two);
            yield* f.blocked(job.to);
            cut = true;
            yield* f.start("svc");
            if (lost === "first") {
              yield* TestClock.adjust(recheck);
              expect(yield* answered(f, 2)).toBe("answered");
              yield* alive(f, (m) => job.submit(m, two), leaf, [1, 2]);
              return;
            }
            yield* expired(f, job.to);
            expect(f.calls.map((c) => c.n)).toEqual([1]);
            expect(refused).toBeGreaterThan(0);
          }),
        ),
      { discard: true },
    ),
  times,
);

// O14. Plant: hold only the first input that arrives during a wait, and this is red.
it.effect.prop(
  "O14 property: every input that arrives while a job waits is kept, and the job answers them in order once it resumes",
  {
    ...draws,
    more: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))),
  },
  ({ more, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { wait, recheck });
      const leaf = draw.order ? ("i1" as const) : ("i2" as const);
      const { job } = yield* waiting(f, leaf, true);
      const all = Array.from({ length: more + 1 }, (_, i) => i + 1);
      for (const n of all.slice(1)) yield* job.submit({ _tag: inputs[leaf], data: { n } });
      yield* f.start("svc");
      yield* TestClock.adjust(recheck);
      expect(yield* answered(f, all.length)).toBe("answered");
      yield* alive(f, job.submit, leaf, all);
    }).pipe(Effect.scoped),
  times,
);

// O17. Plant: after the held input goes on, leave the script without a watch, and this is red.
it.effect.prop(
  "O17 property: a script whose time to look came while it waited reads its steps as often as before once it resumes",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, {
        // Long enough that the deadline's own timer cannot hide a watch that is gone.
        wait: Duration.minutes(2),
        recheck,
        scripts: {
          root: "top",
          files: {
            top: [
              "use @x",
              "from . use push, listener",
              "inputs one p.go",
              "       quit near.probe",
              "outputs gone { reason }",
              "listener as near",
              "push with { changes: @x } as p",
              "@near: ended -> gone!",
            ].join("\n"),
          },
          actors: { x: "project" },
        },
      });
      const svc = yield* f.start("svc");
      const job = yield* f.launch([{ _tag: "process", role: "x", to: svc }]);
      yield* f.child(job.step(1));
      yield* f.stop(svc.name);
      yield* job.submit({ _tag: "one", data: { n: 1 } });
      yield* f.blocked(job.to);
      // A script's steps are looked at every 10 seconds. That time passes here.
      yield* TestClock.adjust(Duration.seconds(12));
      yield* f.handled(job.to, 1);
      yield* f.start("svc");
      yield* TestClock.adjust(recheck);
      expect(yield* answered(f, 1)).toBe("answered");
      yield* job.submit({ _tag: "quit", data: "quit" });
      yield* f.released(job.step(0));
      yield* TestClock.adjust(Duration.seconds(12));
      const heard = yield* Effect.raceFirst(
        Effect.as(f.released(job.to.name), "ended by its edge"),
        Effect.as(pause(), "never read its step"),
      );
      expect(heard).toBe("ended by its edge");
    }).pipe(Effect.scoped),
  times,
);

// O18. Plant: let a failed read end the step of an input that arrives during a wait, and this is red.
it.effect.prop(
  "O18 property: an input that arrives during a wait is kept when a read fails for it, and the job answers it in order once it resumes",
  { ...draws, active: bit, after: Arbitrary.schema(Schema.Literals([0, 1])) },
  ({ active, after, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { wait, recheck });
      const leaf = draw.order ? ("i1" as const) : ("i2" as const);
      const { job } = yield* waiting(f, leaf, active);
      yield* f.fail(job.to.id, after);
      yield* job.submit({ _tag: inputs[leaf], data: { n: 2 } });
      const kept = yield* Effect.raceFirst(
        Effect.as(f.blocked(job.to, 2), "kept"),
        Effect.raceFirst(Effect.as(f.released(f.job), "ended"), Effect.as(pause(), "lost")),
      );
      expect(kept).toBe("kept");
      yield* f.start("svc");
      yield* TestClock.adjust(recheck);
      expect(yield* answered(f, 2)).toBe("answered");
      yield* alive(f, job.submit, leaf, [1, 2]);
    }).pipe(Effect.scoped),
  times,
);

/** What refuses a launch's provider for good: a role whose saved process is another program, or an id that never held its name. */
const causes = ["program", "unknown"] as const;

// O15. Plant: end a refused job with `Process.finish`, and every cause is red.
it.effect.prop(
  "O15 property: a job whose provider is another program or never held its name ends with BindingRefused and starts nothing",
  draws,
  (draw) =>
    Effect.forEach(
      causes,
      (cause) =>
        Effect.scoped(
          Effect.gen(function* () {
            const f = yield* world(draw, {
              scripts: {
                root: "top",
                files: {
                  top: "use @x\nfrom . use push\npush with { changes: @x } as p\ninputs one p.go",
                },
                actors: { x: "project" },
              },
            });
            const svc = yield* f.start("svc", cause !== "program");
            const to =
              cause === "unknown" ? { ...svc, id: Process.Id.make(crypto.randomUUID()) } : svc;
            const job = yield* f.launch([{ _tag: "process", role: "x", to }]);
            const answer = yield* Effect.raceFirst(
              Effect.as(f.released(job.to.name), "ended"),
              Effect.as(f.child(job.step(0)), "started a step"),
            );
            expect(answer, cause).toBe("ended");
            expect(yield* endedAs(f, job.to, "BindingRefused"), cause).toBe(true);
            expect(yield* f.rows(job.step(0))).toEqual([]);
          }),
        ),
      { discard: true },
    ),
  times,
);

const Senders = Arbitrary.schema(
  Schema.Array(Schema.Literals(["guest", "owner"])).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(5),
  ),
);

// O43. Plants: end a running job for an input whose sender may not use the service's room, or only when a turn with no input meets that; or
// go idle there, and the inputs held behind that one are never answered.
it.effect.prop(
  "O43 property: in a running job an input whose sender may use the job's room but not the service's is dropped alone, held behind a wait or not, and every other sender's is answered in order",
  { ...draws, senders: Senders },
  ({ senders, ...draw }) =>
    Effect.forEach(
      [false, true],
      (held) =>
        Effect.gen(function* () {
          const far = "elsewhere";
          let shut = false;
          const f: World = yield* world(draw, {
            wait,
            recheck,
            owned: true,
            verify: (metadata, at) => (at === far ? !shut || byOwner(metadata, f) : undefined),
          });
          const leaf = draw.order ? ("i1" as const) : ("i2" as const);
          const svc = yield* f.start("svc", true, far);
          // The guest starts the job, so its host's looks act for the guest.
          const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
          for (const slot of [slots.i1, slots.i2]) {
            const inner = yield* f.child(job.step(slot));
            yield* f.child(Script.childName(inner.id!, 0));
          }
          shut = true;
          const by = ["owner" as const, ...senders, "owner" as const];
          if (held) yield* f.stop(svc.name);
          for (const [n, sender] of by.entries()) {
            yield* job.submit({ _tag: inputs[leaf], data: { n } }, sender);
            if (held) yield* f.blocked(job.to, n + 1);
          }
          if (held) {
            yield* f.start("svc", true, far);
            yield* TestClock.adjust(recheck);
          }
          const kept = by.flatMap((sender, n) => (sender === "owner" ? [n] : []));
          expect(yield* answered(f, kept.length), String(held)).toBe("answered");
          // The job goes on: a later input is answered too, and the guest's are answered once the guest may use the service again.
          yield* job.submit({ _tag: inputs[leaf], data: { n: 10 } }, "owner");
          expect(yield* answered(f, kept.length + 1), String(held)).toBe("answered");
          shut = false;
          yield* job.submit({ _tag: inputs[leaf], data: { n: 11 } }, "guest");
          expect(yield* answered(f, kept.length + 2), String(held)).toBe("answered");
          expect(f.calls.map((c) => c.n)).toEqual([...kept, 10, 11]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

/** A world whose service `svc` runs a program that does not finish opening after a restart until the test opens the gate. */
const slow = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  options: Parameters<typeof world>[1],
) {
  const gate = yield* Deferred.make<void>();
  const runs = yield* Queue.unbounded<true>();
  const declaration = Program.make("slow", {
    ...blank,
    inputs: { probe: Schema.String.annotate({ actions: [] }) },
    provides: served,
  });
  const program = Result.getOrThrow(
    Program.bind({
      declaration,
      implementation: Program.implement(declaration, {
        inputs: {
          probe: () => Effect.andThen(Queue.offer(runs, true), Deferred.await(gate)),
        },
      }),
    }),
  );
  const f = yield* world(draw, {
    ...options,
    extra: {
      programs: [program],
      declared: [["slow", declaration]],
      services: Context.empty(),
    },
  });
  return { f, gate, runs, program };
});

// O44. Plants: save the job's deadline when the service's saved record says it lives and only this host has not opened it yet; or keep
// waiting as for an opening service after it left, and the job's deadline is never saved.
it.effect.prop(
  "O44 property: after a restart a service that has not finished opening is not a missing one: the job answers its input once it is open and its one deadline is not saved, whichever of the two opens first, and one that leaves instead starts that deadline",
  draws,
  (draw) =>
    Effect.forEach(
      [false, true].flatMap((later) => [false, true].map((leaves) => ({ later, leaves }))),
      ({ later, leaves }) =>
        Effect.gen(function* () {
          const { f, gate, runs, program } = yield* slow(draw, { wait, recheck });
          const leaf = draw.order ? ("i1" as const) : ("i2" as const);
          let svc = yield* f.start("svc", program);
          const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
          for (const slot of [slots.i1, slots.i2]) {
            const inner = yield* f.child(job.step(slot));
            yield* f.child(Script.childName(inner.id!, 0));
          }
          if (later) {
            // The replacement was registered after the job, so the job opens before it.
            yield* f.stop(svc.name);
            svc = yield* f.start("svc", program);
          }
          yield* f.tell(svc, { _tag: "probe", data: "x" });
          yield* Queue.take(runs);
          yield* f.down;
          yield* job.submit({ _tag: inputs[leaf], data: { n: 1 } });
          const up = yield* Effect.forkScoped(f.up);
          // The service's step runs again and is not over while the job gets its input.
          yield* Queue.take(runs);
          // The job meets the service that is not open yet. A runner that took it for a missing one has saved the deadline by now.
          yield* pause(500);
          yield* Deferred.succeed(gate, undefined);
          yield* Fiber.join(up);
          expect(yield* read(f.ledger, "os/binding-deadlines"), String(later)).toEqual([]);
          if (leaves) {
            yield* f.stop(svc.name);
            yield* TestClock.adjust(recheck);
            yield* Effect.raceFirst(f.stalled, pause());
            expect(yield* read(f.ledger, "os/binding-deadlines"), "it left").toHaveLength(1);
            yield* expired(f, job.to);
            return;
          }
          yield* TestClock.adjust(recheck);
          expect(yield* answered(f, 1), String(later)).toBe("answered");
          expect(yield* read(f.ledger, "os/binding-deadlines")).toEqual([]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

/**
 * A running job that waits with one input held: for a provider that left, or for one this host has not finished opening after a restart.
 * `opens` brings the provider there.
 */
const blocked = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  kind: "back" | "opens",
  options: Parameters<typeof world>[1],
) {
  const { f, gate, runs, program } = yield* slow(draw, options);
  const leaf = draw.order ? ("i1" as const) : ("i2" as const);
  const slowly = kind === "opens";
  const svc = yield* f.start("svc", slowly ? program : true);
  const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
  for (const slot of [slots.i1, slots.i2]) {
    const inner = yield* f.child(job.step(slot));
    yield* f.child(Script.childName(inner.id!, 0));
  }
  let opens: Effect.Effect<unknown, unknown> = f.start("svc");
  if (slowly) {
    yield* f.tell(svc, { _tag: "probe", data: "x" });
    yield* Queue.take(runs);
    yield* f.down;
    yield* job.submit({ _tag: inputs[leaf], data: { n: 1 } });
    const up = yield* Effect.forkScoped(f.up);
    yield* Queue.take(runs);
    opens = Effect.andThen(Deferred.succeed(gate, undefined), Fiber.join(up));
  } else {
    yield* f.stop(svc.name);
    yield* job.submit({ _tag: inputs[leaf], data: { n: 1 } });
  }
  return { f, leaf, svc, job, opens };
});

/** How long before its limit a wait looks for its provider once more. */
const last = 100;

/** Past the wait's limit the job still runs, and it answered its held input once. */
const once = Effect.fnUntraced(function* (
  f: World,
  submit: (message: Schema.Json) => Effect.Effect<unknown, unknown>,
  leaf: "i1" | "i2",
  long: number,
) {
  yield* TestClock.adjust(long);
  yield* submit({ _tag: inputs[leaf], data: { n: 9 } });
  expect(yield* answered(f, 2)).toBe("answered");
  expect(f.calls.map((c) => c.n)).toEqual([1, 9]);
});

// O45. Plants: set each recheck a whole recheck later, past the limit, for every wait or only for an opening service's; or ask only whether
// the deadline's timer came, not whether the limit is over, and the job held past it by a pause looks once more and calls.
for (const [kind, provider] of [
  ["back", "a provider that left"],
  ["opens", "a provider this host opens again"],
] as const)
  it.effect.prop(
    `O45 property: a wait for ${provider} looks a last time 100 ms before its limit: one that came back or opened by then is answered once, one that is there at the limit or later is not called and the job ends with BindingExpired, also when a pause crosses the last look`,
    {
      ...draws,
      long: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 2000, maximum: 9000 }))),
      part: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 98 }))),
    },
    ({ long, part, ...draw }) =>
      Effect.forEach(
        // A wait of a few rechecks and a part of one, and a wait shorter than one recheck.
        [
          ...[Math.floor((long * 2) / 5) + 1, long + part * 10].flatMap((every) =>
            (
              [
                ["early", Math.ceil(((long - last) * part) / 100)],
                ["last", long - last - 1],
                ["between", long - last + part],
                ["at", long],
                ["late", long + part],
                ...(kind === "back" ? [["paused", long - last - 1] as const] : []),
              ] as const
            ).map(([when, at]) => ({ long, every, when, at })),
          ),
          // The times first measured on a machine.
          { long: 30_000, every: 8000, when: "last" as const, at: 24_001 },
          { long: 30_000, every: 8000, when: "between" as const, at: 29_999 },
          { long: 30_000, every: 8000, when: "late" as const, at: 30_001 },
        ],
        ({ long, every, when, at }) =>
          Effect.gen(function* () {
            const name = JSON.stringify({ long, every, kind, when, at });
            const { f, leaf, job, opens } = yield* blocked(draw, kind, {
              wait: Duration.millis(long),
              recheck: Duration.millis(every),
              guarded: when === "paused",
            });
            expect(yield* f.blocked(job.to, 1), name).toBe((yield* Clock.currentTimeMillis) + long);
            let now = 0;
            const to = (time: number) =>
              Effect.suspend(() => {
                const by = time - now;
                now = time;
                return TestClock.adjust(by);
              });
            // Every look before the provider is there, each saved before the clock moves on.
            const looks = [long - last];
            for (let look = every; look < long - last; look += every) looks.push(look);
            for (const [i, look] of looks
              .filter((look) => look < at && look <= long - last)
              .toSorted((a, b) => a - b)
              .entries()) {
              yield* to(look);
              yield* f.handled(job.to, i + 1);
            }
            yield* to(at);
            if (when === "paused") yield* f.hold(job.to, "pause");
            yield* opens;
            if (when === "early" || when === "last") {
              yield* to(long - last);
              expect(yield* answered(f, 1), name).toBe("answered");
              yield* once(f, job.submit, leaf, long);
              return;
            }
            yield* to(Math.max(at, long));
            if (when === "paused") {
              yield* pause(200);
              yield* f.hold(job.to, "resume");
            }
            const answer = yield* answered(f, 1);
            // Between the last look and the limit nothing is promised but one call at the most.
            if (when === "between" && answer === "answered") {
              yield* once(f, job.submit, leaf, long);
              return;
            }
            expect(answer, name).toBe("ended");
            expect(yield* endedAs(f, job.to, "BindingExpired"), name).toBe(true);
            expect(f.calls, name).toEqual([]);
          }).pipe(Effect.scoped),
        { discard: true },
      ),
    { ...times, timeout: 600_000 },
  );

/** A time the job cannot look: its host is down, or a person paused it. */
interface Away {
  readonly how: "down" | "pause";
  readonly from: number;
  readonly to: number;
}
/** One wait: how long it may take, how often it looks, when its provider is ready again, and one time it could not look. */
interface Case {
  readonly name: string;
  readonly long: number;
  readonly every: number;
  readonly ready: number;
  /** The provider never left: this host has not finished opening it yet. */
  readonly opening?: true;
  readonly away?: Away | undefined;
}
/** When a check due at `at` runs: at once, or when the job is back. */
const runsAt = (at: number, away?: Away) =>
  away && away.from <= at && at < away.to ? away.to : at;
/** The regular checks of a wait up to `end`: one each `every`, counted on from the one before it, as it really ran. */
const regular = (every: number, end: number, away?: Away) => {
  const all: number[] = [];
  for (let at = runsAt(every, away); at < end; at = runsAt(at + every, away)) all.push(at);
  return all;
};

/** Run one wait and hold it to what its checks promise. */
const promised = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  { name, long, every, ready, opening, away }: Case,
) {
  const why = JSON.stringify({ name, long, every, ready, opening, away });
  const { f, leaf, job, opens } = yield* blocked(draw, opening ? "opens" : "back", {
    wait: Duration.millis(long),
    recheck: Duration.millis(every),
    guarded: away?.how === "pause",
  });
  expect(yield* f.blocked(job.to, 1), why).toBe((yield* Clock.currentTimeMillis) + long);
  const checks = regular(every, long, away);
  const extra = runsAt(long - last, away);
  const inTime = [...checks, ...(long > last ? [extra] : [])].some((at) => ready < at && at < long);
  const steps: Array<readonly [number, Effect.Effect<unknown, unknown, Scope.Scope>]> = [
    [ready, opens],
    ...(away
      ? [
          [away.from, away.how === "down" ? f.down : f.hold(job.to, "pause")] as const,
          [away.to, away.how === "down" ? f.up : f.hold(job.to, "resume")] as const,
        ]
      : []),
    ...[...checks, extra]
      .filter((at) => at > 0 && at < long)
      .map((at) => [at, Effect.void] as const),
    [long, Effect.void],
  ];
  // From ten seconds on, a look at a nested script starts a wait of its own, with its own checks. Only the held input is followed then.
  const exactly =
    long < 10_000
      ? once(f, job.submit, leaf, long)
      : Effect.gen(function* () {
          yield* TestClock.adjust(long);
          yield* pause(200);
          expect(
            f.calls.map((c) => c.n),
            why,
          ).toEqual([1]);
        });
  let now = 0;
  for (const [at, act] of steps.toSorted(([a], [b]) => a - b)) {
    // Every check up to here is over, whatever the runner looks like, before the clock may reach the limit.
    if (at >= long && inTime && f.calls.length === 0)
      expect(yield* answered(f, 1), why).toBe("answered");
    yield* TestClock.adjust(at - now);
    now = at;
    yield* act;
    const gone = away && away.from <= at && at < away.to;
    if (!gone && at < long) yield* f.quiet(job.to);
  }
  if (inTime) {
    yield* exactly;
    return;
  }
  const answer = yield* answered(f, 1);
  // A look at a script may see it too, before the limit. Nothing is promised then but one call at the most.
  if (answer === "answered") {
    expect(ready, why).toBeLessThan(long);
    if (away && away.from <= ready) expect(away.to, why).toBeLessThan(long);
    yield* exactly;
    return;
  }
  expect(answer, why).toBe("ended");
  expect(yield* endedAs(f, job.to, "BindingExpired"), why).toBe(true);
  expect(f.calls, why).toEqual([]);
});

const within = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
/** The time `part` percent of the way between two, both left out. */
const amid = (from: number, to: number, part: number) =>
  from + 1 + Math.floor(((to - from - 2) * part) / 100);

// O46. Plants: let the last look take the place of the regular check behind it; or let the last look of a wait set nothing after it.
it.effect.prop(
  "O46 property: the last look of a wait takes no regular check away: a provider that is ready at a regular check before the limit, or 100 ms before it, is answered once, and one that is not ready until the limit is never called, with a restart or a pause anywhere in the wait",
  {
    ...draws,
    short: within(15, 99),
    long: within(200, 3000),
    count: within(2, 5),
    rest: within(3, 95),
    part: within(0, 100),
    other: within(0, 100),
  },
  ({ short, long, count, rest, part, other, ...draw }) =>
    Effect.forEach(
      [short, long].flatMap((every): Case[] => {
        const down = { how: "down" as const, from: amid(0, every, part), to: 0 };
        const restarted = { ...down, to: amid(every, every * 2, other) };
        // The wait ends less than 100 ms after its last regular check, so that check comes after the last look, or near it.
        const plain = every * count + rest;
        const after = restarted.to + every * (count - 1) + rest;
        const final = every * count;
        const late = Math.max(final - every, plain - last);
        const gap = amid(late, final, part);
        const before = Math.max(plain - last - 1, final - every + 1);
        const paused = amid(before, final - 1, part);
        const pause = (from: number, to: number) => ({ how: "pause" as const, from, to });
        return [
          { name: "last regular check", long: plain, every, ready: gap },
          { name: "last regular check, opening", long: plain, every, ready: gap, opening: true },
          { name: "too late, opening", long: plain, every, ready: plain + other, opening: true },
          {
            name: "last regular check after a restart",
            long: after,
            every,
            ready: amid(Math.max(after - rest - every, after - last), after - rest, part),
            away: restarted,
          },
          { name: "any time", long: plain, every, ready: amid(0, plain, other) },
          { name: "too late", long: plain, every, ready: plain + other },
          {
            name: "paused over the last look",
            long: plain,
            every,
            ready: paused,
            away: pause(before, amid(paused, final, other)),
          },
          {
            name: "paused over the last regular check",
            long: plain,
            every,
            ready: gap,
            away: pause(final - 1, amid(final, plain, other)),
          },
          {
            name: "paused over the limit",
            long: plain,
            every,
            ready: gap,
            away: pause(gap, plain + other),
          },
        ];
      }),
      (one) => Effect.scoped(promised(draw, one)),
      { discard: true },
    ),
  { ...times, timeout: 600_000 },
);

// O47. Plants: the same as O46's.
for (const one of [
  {
    name: "a restart before the first recheck, with the default recheck",
    long: 30_000,
    every: 5000,
    ready: 29_925,
    away: { how: "down", from: 4000, to: 9950 },
  },
  { name: "a regular check just before the limit", long: 5001, every: 5000, ready: 4999 },
  { name: "a provider back with one recheck to go", long: 30_000, every: 5000, ready: 24_999 },
  { name: "a wait as short as the last look", long: 100, every: 20, ready: 50 },
  { name: "a short wait with short rechecks", long: 150, every: 20, ready: 70 },
] satisfies Case[])
  it.effect.prop(
    `O47 property: a measured wait is answered once: ${one.name}`,
    draws,
    (draw) => Effect.scoped(promised(draw, one)),
    times,
  );

// O48. Plant: compare an input's missing timer with the wait's missing one, and any input after the last check takes the wait over.
it.effect.prop(
  "O48 property: another sender's input never takes a wait over: after the last check of a wait for an opening service that left, or before it, the limit does not move and the wait stays the first sender's",
  draws,
  (draw) =>
    Effect.forEach(
      ["before", "after"] as const,
      (when) =>
        Effect.gen(function* () {
          const { f, leaf, svc, job, opens } = yield* blocked(draw, "opens", {
            wait,
            recheck,
            owned: true,
          });
          const saved = Effect.map(f.states(job.to), (states) => {
            const {
              deadline: limit,
              asker,
              ends,
            } = states["binding-wait"] as {
              readonly deadline: number;
              readonly asker: Program.Metadata;
              readonly ends: string;
            };
            return { limit, asker, ends };
          });
          const start = yield* Clock.currentTimeMillis;
          yield* f.blocked(job.to, 1);
          const first = yield* saved;
          expect(first.limit, when).toBe(start + deadline);
          const checks = regular(Duration.toMillis(recheck), deadline);
          let now = 0;
          for (const at of when === "after" ? [...checks, deadline - last] : checks) {
            yield* TestClock.adjust(at - now);
            now = at;
            yield* f.quiet(job.to);
          }
          yield* opens;
          yield* f.stop(svc.name);
          yield* job.submit({ _tag: inputs[leaf], data: { n: 2 } }, "owner");
          yield* f.blocked(job.to, 2);
          expect(yield* saved, when).toEqual(first);
          expect(yield* read(f.ledger, "os/binding-deadlines"), when).toEqual([]);
          if (when === "before") return;
          yield* TestClock.adjust(deadline - now);
          expect(yield* answered(f, 1), when).toBe("ended");
          expect(yield* endedAs(f, job.to, "BindingExpired"), when).toBe(true);
          expect(f.calls, when).toEqual([]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// O49. Plants: send the oldest held input on in the step of another sender's message; or drop it there with no check of its own sender.
it.effect.prop(
  "O49 property: when an input ends a wait, each held input goes out only for its own sender: one who lost the job's room or the service's meanwhile is dropped, every other one is answered once and in order, and the job goes on, also after a restart",
  { ...draws, senders: Senders, turn: within(0, 2) },
  ({ senders, turn, ...draw }) =>
    Effect.forEach(
      (["room", "service", "nothing"] as const)
        .flatMap((lost) =>
          [true, false].flatMap((guarded) =>
            [true, false].map((active) => ({ lost, guarded, active })),
          ),
        )
        .map((one, i) => ({
          ...one,
          restart: (["none", "before", "after"] as const)[(i + turn) % 3],
        })),
      ({ lost, guarded, active, restart }) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ lost, guarded, active, restart, senders });
          const far = "elsewhere";
          let shut = false;
          const f: World = yield* world(draw, {
            wait,
            recheck,
            guarded,
            owned: true,
            verify: (metadata, at) => (at === far ? !shut || byOwner(metadata, f) : undefined),
          });
          const leaf = draw.order ? ("i1" as const) : ("i2" as const);
          const [first, ...more] = senders;
          const { job } = yield* waiting(f, leaf, active, first, far);
          for (const [i, sender] of more.entries()) {
            yield* job.submit({ _tag: inputs[leaf], data: { n: i + 2 } }, sender);
            yield* f.blocked(job.to, i + 2);
          }
          if (lost === "room") yield* f.revoke;
          shut = lost === "service";
          yield* f.start("svc", true, far);
          if (restart === "before") yield* f.down;
          // No clock moves, so an input ends the wait, not a recheck. A second one comes right behind it.
          const late = [10, 11];
          for (const n of late) yield* job.submit({ _tag: inputs[leaf], data: { n } }, "owner");
          if (restart === "before") yield* f.up;
          const kept = senders.flatMap((sender, i) =>
            sender === "owner" || lost === "nothing" ? [i + 1] : [],
          );
          const all = [...kept, ...late];
          const answer = yield* answered(f, all.length);
          expect({ answer, calls: f.calls.map((c) => c.n) }, why).toEqual({
            answer: "answered",
            calls: all,
          });
          if (restart === "after") yield* f.restart;
          yield* job.submit({ _tag: inputs[leaf], data: { n: 12 } }, "owner");
          expect(yield* answered(f, all.length + 1), why).toBe("answered");
          expect(
            f.calls.map((c) => c.n),
            why,
          ).toEqual([...all, 12]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  { ...times, timeout: 600_000 },
);

// O50. Plant: forget the regular check still to come when an ordinary input arrives.
it.effect.prop(
  "O50 property: an input that arrives before the last look of a wait takes no regular check away: a provider that is ready only at the regular check behind it answers every held input",
  { ...draws, every: within(300, 3000), rest: within(3, 95), part: within(0, 100) },
  ({ every, rest, part, ...draw }) =>
    Effect.gen(function* () {
      const long = every + rest;
      const { f, leaf, job, opens } = yield* blocked(draw, "back", {
        wait: Duration.millis(long),
        recheck: Duration.millis(every),
      });
      yield* f.blocked(job.to, 1);
      const arrives = amid(0, long - last, part);
      yield* TestClock.adjust(arrives);
      yield* job.submit({ _tag: inputs[leaf], data: { n: 2 } });
      yield* f.blocked(job.to, 2);
      const ready = amid(long - last, every, part);
      yield* TestClock.adjust(long - last - arrives);
      yield* f.quiet(job.to);
      yield* TestClock.adjust(ready - (long - last));
      yield* opens;
      yield* TestClock.adjust(every - ready);
      expect(yield* answered(f, 2)).toBe("answered");
      expect(f.calls.map((c) => c.n)).toEqual([1, 2]);
    }).pipe(Effect.scoped),
  times,
);

// O51. Plants: check the oldest held input's sender only when an input ended the wait, not when the wait's own recheck did; or only when
// the wait has just ended, not when an input arrives while others are still held.
it.effect.prop(
  "O51 property: a held input whose sender lost the job is dropped alone, whoever the wait acted for: when a recheck for another sender ends the wait, and when another sender's input arrives while it is still held after the wait",
  draws,
  (draw) =>
    Effect.forEach(
      ["recheck", "held"] as const,
      (kind) =>
        Effect.gen(function* () {
          const f = yield* world(draw, { wait, recheck, owned: true });
          const leaf = draw.order ? ("i1" as const) : ("i2" as const);
          // The owner's input ends the first wait and starts the script, so its host's looks act for the owner.
          const { job } = yield* waiting(f, leaf, false, "owner");
          const svc = yield* f.start("svc");
          yield* job.submit({ _tag: inputs[leaf], data: { n: 2 } }, "owner");
          expect(yield* answered(f, 2), kind).toBe("answered");
          yield* f.quiet(job.to);
          yield* f.stop(svc.name);
          if (kind === "recheck") {
            // A look finds the service gone, so this wait acts for the owner, with nothing held.
            yield* TestClock.adjust("10 seconds");
            yield* f.blocked(job.to);
          }
          yield* job.submit({ _tag: inputs[leaf], data: { n: 3 } }, "guest");
          yield* f.blocked(job.to, 1);
          yield* job.submit({ _tag: inputs[leaf], data: { n: 4 } }, "owner");
          yield* f.blocked(job.to, 2);
          if (kind === "recheck") yield* f.revoke;
          yield* f.start("svc");
          if (kind === "recheck") yield* TestClock.adjust(recheck);
          else {
            // The turn for the oldest one cannot read the ledger, so it is still held when the next input comes.
            yield* f.fail(job.to.id, 2);
            yield* job.submit({ _tag: inputs[leaf], data: { n: 5 } }, "owner");
            yield* f.failed(job.to);
            yield* f.quiet(job.to);
            const { waiting: waits, held } = (yield* f.states(job.to))["binding-wait"] as {
              readonly waiting: boolean;
              readonly held: readonly unknown[];
            };
            expect({ waits, held: held.length }).toEqual({ waits: false, held: 3 });
            yield* f.revoke;
          }
          yield* job.submit({ _tag: inputs[leaf], data: { n: 6 } }, "owner");
          const all = kind === "recheck" ? [1, 2, 4, 6] : [1, 2, 4, 5, 6];
          const answer = yield* answered(f, all.length);
          expect({ kind, answer, calls: f.calls.map((c) => c.n) }).toEqual({
            kind,
            answer: "answered",
            calls: all,
          });
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// I16. Plant: look for events alone, and an input held back is answered only when something else comes.
it.effect.prop(
  "I16 property: inputs still held after a wait, because the turn for the oldest could not read, are answered once and in order by the next looks, though nothing else comes",
  { ...draws, count: Arbitrary.schema(Schema.Literals([1, 2, 3])) },
  ({ count, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { wait, recheck });
      const leaf = draw.order ? ("i1" as const) : ("i2" as const);
      const { job } = yield* waiting(f, leaf, true);
      for (let n = 2; n <= count; n++) {
        yield* job.submit({ _tag: inputs[leaf], data: { n } });
        yield* f.blocked(job.to, n);
      }
      yield* f.start("svc");
      // The recheck reads twice and ends the wait. The script's next turn, for the oldest input, cannot read.
      yield* f.fail(job.to.id, 2);
      yield* TestClock.adjust(recheck);
      yield* f.failed(job.to);
      yield* f.quiet(job.to);
      const after = (yield* f.states(job.to))["binding-wait"] as {
        readonly waiting: boolean;
        readonly held: readonly unknown[];
      };
      expect({ waits: after.waiting, held: after.held.length }).toEqual({
        waits: false,
        held: count,
      });
      expect(f.calls).toEqual([]);
      yield* TestClock.adjust("10 seconds");
      expect(yield* answered(f, count)).toBe("answered");
      expect(f.calls.map((c) => c.n)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
    }).pipe(Effect.scoped),
  times,
);
