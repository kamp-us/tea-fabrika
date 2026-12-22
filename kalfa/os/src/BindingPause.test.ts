import { expect, it } from "@effect/vitest";
import { Process, Program, Tool } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Duration, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { inputs, slots, world } from "./Bindings.test-support.ts";
import { Script } from "./index.ts";
import { lab } from "./Pause.test-support.ts";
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
  "O19 property: a job whose sender is revoked while it waits still ends with BindingExpired at its deadline, and no call reaches the replacement",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { wait, recheck, owned: true });
      const { job } = yield* waiting(f, leafOf(draw));
      yield* f.start("svc");
      yield* f.revoke;
      yield* TestClock.adjust(deadline * 3);
      expect(yield* outcome(f, 1)).toBe("ended");
      expect(yield* expired(f, job.to)).toBe(true);
      expect(f.calls).toEqual([]);
    }).pipe(Effect.scoped),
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

// O24. Plant: ask the provider again without asking the guard first.
it.effect.prop(
  "O24 property: a paused job whose provider is away makes no call until it is resumed, then exactly one that is accepted, from a deferred tool as from retryWhile",
  draws,
  (draw) =>
    Effect.forEach(
      [true, false],
      (deferred) =>
        Effect.gen(function* () {
          let serving = false;
          let asked = 0;
          let accepted = 0;
          const call = Effect.suspend(() => {
            asked++;
            if (!serving)
              return Effect.fail({ _tag: "BindingUnavailable", role: "changes" } as const);
            accepted++;
            return Effect.succeed(1);
          });
          const later = Tool.deferred("later", {
            parameters: Schema.Int,
            success: Schema.Int,
            execute: () => Effect.asVoid(call),
          });
          const worker = Program.make("worker").pipe(
            Program.inputs(Schema.Union([Schema.Int, later.answer]), (n) =>
              typeof n !== "number"
                ? Effect.void
                : deferred
                  ? later(n)
                  : Effect.asVoid(
                      Program.retryWhile(
                        () => call,
                        (n): n is never => n < 0,
                      ),
                    ),
            ),
          );
          const f = yield* lab(draw, [worker]);
          const to = yield* f.start(yield* f.open, Process.Name.make("worker"), worker);
          yield* f.send(to, "go", draw.word);
          for (let i = 0; i < 100 && asked < 2; i++) {
            yield* pause(10);
            yield* TestClock.adjust("1 second");
          }
          expect(asked).toBeGreaterThanOrEqual(2);
          expect((yield* f.control(to, "pause"))._tag).toBe("accepted");
          const before = asked;
          serving = true;
          for (let i = 0; i < 10; i++) {
            yield* TestClock.adjust("5 seconds");
            yield* pause(10);
          }
          expect({ deferred, asked }).toEqual({ deferred, asked: before });
          expect((yield* f.control(to, "resume"))._tag).toBe("accepted");
          for (let i = 0; i < 200 && !accepted; i++) {
            yield* pause(10);
            yield* TestClock.adjust("5 seconds");
          }
          yield* pause(100);
          expect({ asked, accepted }).toEqual({ asked: before + 1, accepted: 1 });
        }).pipe(Effect.scoped),
      { discard: true },
    ),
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
