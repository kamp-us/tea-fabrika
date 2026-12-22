import { expect, it } from "@effect/vitest";
import type { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Duration, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { endedAs, inputs, slots, world } from "./Bindings.test-support.ts";
import { Script } from "./index.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

type World = Effect.Success<ReturnType<typeof world>>;
type Job = Effect.Success<ReturnType<World["launch"]>>;
const waits = { wait: Duration.seconds(30), recheck: Duration.seconds(8), owned: true };
const times = { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) }, timeout: 240_000 };
const far = "elsewhere";
const both = [true, false] as const;

const byOwner = (metadata: Program.Metadata, f: Pick<World, "owner">) =>
  JSON.stringify(metadata).includes(JSON.stringify(f.owner));
/** Real time, for a job that should have moved and did not. A passing run never waits for it. */
const pause = Effect.promise(() => new Promise<void>((done) => setTimeout(done, 10_000)));
/** Wait for `ready`, or answer how the job failed to get there: its end, or no movement at all. */
const reached = <A, E, R>(f: World, ready: Effect.Effect<A, E, R>, name: string) =>
  Effect.raceFirst(
    Effect.as(ready, name),
    Effect.raceFirst(Effect.as(f.released(f.job), "ended"), Effect.as(pause, "stuck")),
  );
/** Wait until the job has saved the ends of `count` steps. */
const taken = Effect.fnUntraced(function* (f: World, job: Job, count: number) {
  expect(yield* reached(f, f.saved(job.to, count), "taken")).toBe("taken");
});
/** Wait until the job's calls reach `total`, or answer how it failed to: its end, or no movement at all. */
const answered = (f: World, total: number) => reached(f, f.called(total), "answered");
/** The number an input carries. */
const numberIn = (message: Schema.Json) =>
  (message as { readonly data?: { readonly n?: number } }).data?.n;
const numbers = (f: World) => f.calls.map((call) => call.n);
/** Every step of the job started, and both nested scripts' own. */
const settled = Effect.fnUntraced(function* (f: World, job: Job) {
  for (const slot of [slots.i1, slots.i2]) {
    const nested = yield* f.child(job.step(slot));
    yield* f.child(Script.childName(nested.id!, 0));
  }
});
/** The rows of each of the job's steps, by slot. */
const steps = (f: World, job: Job) =>
  Effect.forEach(Object.values(slots), (slot) =>
    Effect.map(f.rows(job.step(slot)), (rows) => rows.map((row) => row.type)),
  );
/** The messages of a process that were set aside, each with its reason, by the number they carried. */
const aside = (f: World, to: { readonly name: string; readonly id: string }) =>
  Effect.gen(function* () {
    const inbox = yield* read(f.ledger, "inbox/" + to.name);
    return (yield* read(f.ledger, "os/refusals")).flatMap((row) => {
      const {
        to: at,
        entry,
        reason,
      } = row.body as {
        readonly to: { readonly id: string };
        readonly entry: string;
        readonly reason: string;
      };
      const mail = inbox.find((one) => one.id === entry)?.body as
        | { readonly message: { readonly _tag: string; readonly data?: { readonly n: number } } }
        | undefined;
      return at.id === to.id && mail
        ? [{ message: mail.message.data?.n ?? mail.message._tag, reason }]
        : [];
    });
  });
const Senders = Arbitrary.schema(
  Schema.Array(Schema.Literals(["guest", "owner"])).check(Schema.isMaxLength(4)),
);

// O52. Plant: answer a sender without the service as the other two causes.
it.effect.prop(
  "O52 property: a job that has not started sets aside each message whose sender may not use its service, the wake too, and starts on the first one whose sender may",
  { ...draws, senders: Senders },
  ({ senders, ...draw }) =>
    Effect.forEach(
      both,
      (guarded) =>
        Effect.gen(function* () {
          let shut = true;
          const f: World = yield* world(draw, {
            ...waits,
            guarded,
            verify: (metadata, at) => (at === far ? !shut || byOwner(metadata, f) : undefined),
          });
          const leaf = draw.order ? "i1" : "p1";
          const svc = yield* f.start("svc", true, far);
          const { p1, p2, ...own } = slots;
          // The guest wakes the job.
          const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
          yield* job.submit({ _tag: inputs[leaf], data: { n: 1 } }, "guest");
          yield* taken(f, job, 2);
          expect(yield* endedAs(f, job.to, "BindingRefused")).toBe(false);
          for (const slot of [p1, p2, ...Object.values(own)])
            expect(yield* f.rows(job.step(slot))).toEqual([]);
          const by = [...senders, "owner" as const];
          for (const [i, sender] of by.entries())
            yield* job.submit({ _tag: inputs[leaf], data: { n: i + 2 } }, sender);
          const kept = by.flatMap((sender, i) => (sender === "owner" ? [i + 2] : []));
          expect(yield* answered(f, kept.length)).toBe("answered");
          shut = false;
          yield* job.submit({ _tag: inputs[leaf], data: { n: 20 } }, "guest");
          expect(yield* answered(f, kept.length + 1)).toBe("answered");
          expect(numbers(f)).toEqual([...kept, 20]);
          const lost = [
            "@wake",
            1,
            ...by.flatMap((sender, i) => (sender === "guest" ? [i + 2] : [])),
          ];
          expect(yield* aside(f, job.to)).toEqual(
            lost.map((message) => ({ message, reason: "denied" })),
          );
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

/** The sends of a process that were refused, each with its reason. */
const refused = (f: World, id: string) =>
  Effect.map(read(f.ledger), (rows) =>
    rows.flatMap((row) => {
      const { send, decision } = row.body as {
        readonly send: { readonly issuer: string };
        readonly decision: { readonly _tag: string; readonly reason?: string };
      };
      return send.issuer === id && decision._tag === "refused" ? [decision.reason] : [];
    }),
  );
/** A room of its own for the job, which the guest may use until their grant goes. */
const shared = Effect.fnUntraced(function* (f: World) {
  yield* f.add("public", f.room, f.name, "own");
  yield* f.setup(f.room);
  const grant = (type: "Write" | "Delete") =>
    Effect.orDie(Effect.asVoid(f.grant(f.room, "user", f.them, type)));
  yield* grant("Write");
  return { room: f.room, lose: grant("Delete"), regain: grant("Write") };
});

const points = [
  { at: "check", nth: 1 },
  { at: "check", nth: 2 },
  { at: "send", nth: 1 },
  { at: "send", nth: 2 },
  { at: "accepted", nth: 1 },
] as const;

/** The sender's key is revoked, or only their grant on the job's room goes. */
const losses = [
  { lost: "key", guarded: true },
  { lost: "key", guarded: false },
  { lost: "room", guarded: true },
] as const;

// O53. Plants: let the refused send die in the runner; or save no decision for it.
it.effect.prop(
  "O53 property: when a sender's access ends while a step works on their message, it alone is set aside, on record with its reason, and stays so; an accepted one stays accepted; every later message is answered once, also after a restart, and theirs too once their access is back",
  draws,
  (draw) =>
    Effect.forEach(
      points.flatMap((point) =>
        (["p1", "i1"] as const).flatMap((leaf) =>
          losses.map((loss) => ({ ...point, leaf, ...loss })),
        ),
      ),
      ({ at, nth, leaf, lost, guarded }) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ at, nth, leaf, lost, guarded });
          let seen = -1;
          let lose = Effect.void;
          const point = (here: string) =>
            Effect.suspend(() => {
              if (at !== here || seen < 0 || ++seen !== nth) return Effect.void;
              seen = -1;
              return lose;
            });
          const f = yield* world(draw, {
            ...waits,
            guarded,
            // The nested leaf's sends are the two of the guest's message: the job may pass the owner's next one on between them. The direct
            // leaf sends it once, so its second send is the owner's.
            beforeDispatch: (_to, message) =>
              leaf === "p1" || numberIn(message) === 2 ? point("send") : Effect.void,
            afterVerify: () => point("check"),
          });
          const own = yield* shared(f);
          lose = lost === "room" ? own.lose : Effect.orDie(f.revoke);
          const svc = yield* f.start("svc");
          const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }], own.room);
          yield* settled(f, job);
          yield* f.quiet(job.to);
          const tell = (n: number, by: "guest" | "owner") =>
            job.submit({ _tag: inputs[leaf], data: { n } }, by);
          seen = 0;
          yield* tell(2, "guest");
          // The direct step's message takes one send, the nested one's two.
          const through = at === "accepted" || (at === "send" && nth === 2 && leaf === "p1");
          if (through) expect(yield* answered(f, 1), why).toBe("answered");
          if (at === "accepted") yield* lose;
          const kept = through ? [2] : [];
          yield* tell(9, "owner");
          expect(yield* answered(f, kept.length + 1), why).toBe("answered");
          yield* f.restart;
          yield* tell(10, "owner");
          expect(yield* answered(f, kept.length + 2), why).toBe("answered");
          // A revoked key never comes back. A grant does.
          const back = lost === "room" ? [11] : [];
          for (const n of back) {
            yield* own.regain;
            yield* f.restart;
            yield* tell(n, "guest");
            expect(yield* answered(f, kept.length + 3), why).toBe("answered");
          }
          expect(numbers(f), why).toEqual([...kept, 9, 10, ...back]);
          if (through) return;
          const nested = yield* f.child(job.step(slots.i1));
          const inner = { name: job.step(slots.i1), id: nested.id! };
          const records = [
            ...(yield* aside(f, job.to)).map((one) => one.message + " " + one.reason),
            ...(yield* aside(f, inner)).map((one) => one.message + " " + one.reason),
            ...(yield* refused(f, job.to.id)),
            ...(yield* refused(f, inner.id)),
          ];
          // Which of the checks and sends met the lost access is the point drawn above. One of them wrote it down, once.
          expect(records, why).toEqual([
            at === "send" ? "denied" : expect.stringMatching(/denied$/u),
          ]);
        }).pipe(Effect.scoped),
      { discard: true, concurrency: 4 },
    ),
  { ...times, arbitrary: { runs: runsFor({ fast: 3, full: 6 }) } },
);

// O54. Plants: leave the steps running that the dropped step had started; or let the guard's refusal of the runner's tool be a defect; or
// finish when the access ends just before a start the guard had allowed.
it.effect.prop(
  "O54 property: when a sender's access ends while the job starts its steps, none of them is left running, also when the host restarts before they are ended or while they are, and the next message starts them all and is answered",
  draws,
  (draw) =>
    Effect.forEach(
      Object.values(slots).flatMap((last) =>
        (["none", "allowed", "started", "exited"] as const).map((restart) => ({ last, restart })),
      ),
      ({ last, restart }) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ last, restart });
          let cut: (name: string, type: string) => Effect.Effect<void> = () => Effect.void;
          let allowed: (name: string, tool: string) => Effect.Effect<void> = () => Effect.void;
          const f: World = yield* world(draw, {
            ...waits,
            guarded: true,
            afterFact: (name, type) => cut(name, type),
            afterHandoff: (name, tool) => allowed(name, tool),
          });
          const svc = yield* f.start("svc");
          const job = yield* f.register([{ _tag: "process", role: "changes", to: svc }]);
          const reachedCut = yield* Deferred.make<void>();
          const over = yield* Deferred.make<void>();
          yield* Effect.addFinalizer(() => Deferred.succeed(over, undefined));
          /** Stop the host at this fact, as a crash does. The next one opens on what is saved. */
          const hold = Effect.andThen(
            Deferred.succeed(reachedCut, undefined),
            Deferred.await(over),
          );
          cut = (name, type) => {
            if (name !== job.step(last) || restart === "allowed") return Effect.void;
            if (type === "started")
              return Effect.andThen(
                Effect.orDie(f.revoke),
                restart === "started" ? hold : Effect.void,
              );
            return type === "exited" && restart === "exited" ? hold : Effect.void;
          };
          let starts = 0;
          if (restart === "allowed")
            allowed = (name, tool) =>
              name === job.to.name && tool === "program.startChild" && starts++ === last
                ? Effect.orDie(f.revoke)
                : Effect.void;
          yield* job.submit({ _tag: "@wake" }, "guest");
          if (restart === "started" || restart === "exited") {
            expect(yield* reached(f, Deferred.await(reachedCut), "cut"), why).toBe("cut");
            cut = () => Effect.void;
            yield* f.up;
          }
          yield* taken(f, job, 1);
          cut = () => Effect.void;
          for (const [slot, rows] of (yield* steps(f, job)).entries())
            expect(rows.at(-1), why + ", slot " + slot).toBe(
              slot < last || (slot === last && restart !== "allowed") ? "released" : undefined,
            );
          expect(yield* aside(f, job.to), why).toEqual([{ message: "@wake", reason: "denied" }]);
          yield* job.submit({ _tag: inputs.i1, data: { n: 9 } }, "owner");
          expect(yield* answered(f, 1), why).toBe("answered");
          for (const rows of yield* steps(f, job)) expect(rows.at(-1), why).toBe("started");
        }).pipe(Effect.scoped),
      { discard: true, concurrency: 4 },
    ),
  times,
);

// O55. Plant: end the job with `Process.finish` there.
it.effect.prop(
  "O55 property: a message whose sender may not read the script's sources is set aside alone, before the job starts and after it, and the next one is answered",
  draws,
  (draw) =>
    Effect.forEach(
      (["denied", "unauthenticated"] as const).flatMap((reason) =>
        both.map((active) => ({ reason, active })),
      ),
      ({ reason, active }) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ reason, active });
          let closed = !active;
          const f = yield* world(draw, { ...waits, refuses: () => (closed ? reason : undefined) });
          const svc = yield* f.start("svc");
          const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
          if (active) {
            yield* settled(f, job);
            yield* f.quiet(job.to);
          } else yield* taken(f, job, 1);
          closed = true;
          const before = yield* f.steps(job.to);
          yield* job.submit({ _tag: inputs.p1, data: { n: 2 } }, "guest");
          yield* taken(f, job, before + 1);
          closed = false;
          yield* job.submit({ _tag: inputs.p1, data: { n: 9 } }, "owner");
          expect(yield* answered(f, 1), why).toBe("answered");
          expect(numbers(f), why).toEqual([9]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// O56. Plant: do not read the record when a step runs again, and the message set aside is answered.
it.effect.prop(
  "O56 property: a message set aside just before the host stops stays set aside, though its sender's access is back when the host opens again, before the job starts and after it",
  draws,
  (draw) =>
    Effect.forEach(
      both,
      (active) =>
        Effect.gen(function* () {
          const why = "active " + active;
          let shut = false;
          const cut = yield* Deferred.make<void>();
          const over = yield* Deferred.make<void>();
          let hold = Effect.void;
          const f: World = yield* world(draw, {
            ...waits,
            verify: (metadata, at) => (at === far ? !shut || byOwner(metadata, f) : undefined),
            afterAside: Effect.suspend(() => hold),
          });
          yield* Effect.addFinalizer(() => Deferred.succeed(over, undefined));
          const svc = yield* f.start("svc", true, far);
          const job = yield* f.register([{ _tag: "process", role: "changes", to: svc }]);
          if (active) {
            yield* job.submit({ _tag: "@wake" }, "guest");
            yield* settled(f, job);
            yield* f.quiet(job.to);
          }
          shut = true;
          hold = Effect.andThen(Deferred.succeed(cut, undefined), Deferred.await(over));
          yield* job.submit({ _tag: inputs.p1, data: { n: 2 } }, "guest");
          expect(yield* reached(f, Deferred.await(cut), "cut"), why).toBe("cut");
          hold = Effect.void;
          shut = false;
          yield* f.up;
          yield* job.submit({ _tag: inputs.p1, data: { n: 9 } }, "owner");
          expect(yield* answered(f, 1), why).toBe("answered");
          yield* job.submit({ _tag: inputs.p1, data: { n: 10 } }, "guest");
          expect(yield* answered(f, 2), why).toBe("answered");
          expect(numbers(f), why).toEqual([9, 10]);
          expect(yield* aside(f, job.to), why).toEqual([{ message: 2, reason: "denied" }]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// O57. Plant: ask for the record of the timer's own turn, not of the held message it answers, when a step runs again.
it.effect.prop(
  "O57 property: a message held behind a wait and set aside just before the host stops stays set aside, though its sender's access is back when the host opens again, and the ones behind it are answered in order",
  {
    ...draws,
    behind: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))),
  },
  ({ behind, ...draw }) =>
    Effect.forEach(
      both,
      (guarded) =>
        Effect.gen(function* () {
          let shut = false;
          const cut = yield* Deferred.make<void>();
          const over = yield* Deferred.make<void>();
          let hold = Effect.void;
          const f: World = yield* world(draw, {
            ...waits,
            guarded,
            verify: (metadata, at) => (at === far ? !shut || byOwner(metadata, f) : undefined),
            afterAside: Effect.suspend(() => hold),
          });
          yield* Effect.addFinalizer(() => Deferred.succeed(over, undefined));
          const svc = yield* f.start("svc", true, far);
          const job = yield* f.register([{ _tag: "process", role: "changes", to: svc }]);
          yield* job.submit({ _tag: "@wake" }, "owner");
          yield* settled(f, job);
          yield* f.quiet(job.to);
          yield* f.stop(svc.name);
          const by = ["owner" as const, "guest" as const, ...Array(behind).fill("owner" as const)];
          for (const [i, sender] of by.entries()) {
            yield* job.submit({ _tag: inputs.p1, data: { n: i + 1 } }, sender);
            yield* f.blocked(job.to, i + 1);
          }
          shut = true;
          hold = Effect.andThen(Deferred.succeed(cut, undefined), Deferred.await(over));
          yield* f.start("svc", true, far);
          yield* TestClock.adjust(waits.recheck);
          expect(yield* reached(f, Deferred.await(cut), "cut")).toBe("cut");
          // The first message is answered and saved before the host stops, or its step would rightly ask again.
          const leaf = yield* f.child(job.step(slots.p1));
          yield* f.quiet({ name: job.step(slots.p1), id: leaf.id! });
          hold = Effect.void;
          shut = false;
          yield* f.up;
          yield* job.submit({ _tag: inputs.p1, data: { n: 9 } }, "owner");
          const all = [1, ...by.slice(2).map((_, i) => i + 3), 9];
          expect(yield* answered(f, all.length)).toBe("answered");
          expect(numbers(f)).toEqual(all);
          expect(yield* aside(f, job.to)).toEqual([{ message: 2, reason: "denied" }]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);
