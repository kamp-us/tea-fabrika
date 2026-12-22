import { expect, it } from "@effect/vitest";
import { AgentId, IdentityUnavailable, Membership } from "@kalfa/identity";
import { Ledger, StorageFailed } from "@kalfa/ledger";
import { Process, Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Cause, Deferred, Effect, Exit, Fiber, Option, Redacted, Schema, Stream } from "effect";

import { AgentsUnavailable } from "./ledger.ts";
import {
  calls,
  changes,
  first,
  homeOf,
  inputs,
  program,
  rows,
  runs,
  services,
  setup,
  view,
} from "./Program.test-support.ts";

const lost = new StorageFailed({ cause: Redacted.make("lost") });
const other = Program.make("other");
const place = Process.Place.make("host");

it.effect.prop(
  "G2 a recovered owner can finish leaving an exact released start across reuse",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const ending of ["stop", "kill"] as const) {
        for (const reuse of [false, true]) {
          yield* Effect.gen(function* () {
            const host = yield* setup(draw);
            const { book, request, summon, members, human, address } = host;
            const recover = ProcessLedger.recoverOn(book, { place, programs: [program, other] });
            const original = yield* Effect.scoped(
              Effect.gen(function* () {
                const process = yield* recover;
                const start = yield* summon(request, draw.id).pipe(
                  Effect.provideService(Process, process),
                );
                const error = new IdentityUnavailable({ reason: lost });
                const end = host[ending](draw.id).pipe(
                  Effect.provideService(Process, process),
                  Effect.provideService(Membership, {
                    ...members,
                    submit: () => Effect.fail(error),
                  }),
                );
                expect(yield* Effect.flip(end)).toBe(error);
                expect(yield* process.whereis(address)).toEqual(Option.none());
                return start;
              }),
            );
            const again = yield* recover;
            if (reuse)
              yield* again.startChild({ name: address, program: other }, { id: "successor" });
            const before = yield* again.whereis(address);
            expect(Option.isSome(before)).toBe(reuse);
            const mismatch = { id: "wrong-request", startRequest: "not-the-start" };
            expect(
              yield* Effect.flip(
                again.terminateChild({ name: address, id: original.id }, mismatch),
              ),
            ).toMatchObject({ _tag: "NotChild" });
            if (Option.isSome(before) && before.value.id) {
              const stale = { id: "wrong-id", startRequest: "agents.summon:" + draw.id };
              expect(
                yield* Effect.flip(
                  again.terminateChild({ name: address, id: before.value.id }, stale),
                ),
              ).toMatchObject({ _tag: "NotChild" });
            }
            const wrong = calls(
              first,
              homeOf({
                name: "wrong",
                pid: Process.Pid.make("0d0b7a7e-55a4-4d55-9f55-0b1f8d2c7e02"),
              }),
            );
            expect(
              yield* Effect.flip(
                wrong[ending](draw.id).pipe(Effect.provideService(Process, again)),
              ),
            ).toMatchObject({ _tag: "NotChild" });
            expect((yield* view).agentsFor(human)).toMatchObject([{ id: original.agent }]);
            yield* host[ending](draw.id).pipe(Effect.provideService(Process, again));
            expect((yield* view).agentsFor(human)).toHaveLength(0);
            expect((yield* changes).map((row) => row.type)).toEqual(["created", "joined", "left"]);
            expect(yield* again.whereis(address)).toEqual(before);
          }).pipe(Effect.provide(services));
        }
      }
    }),
  runs,
);

it.effect.prop(
  "E2 an identical summon can reclaim a name after a booting occupant releases it",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const durable of [false, true]) {
        yield* Effect.gen(function* () {
          const host = yield* setup(draw);
          const { request, summon, address, human } = host;
          const entered = yield* Deferred.make<void>();
          const gate = yield* Deferred.make<void>();
          const blocking = Program.make("foreign").pipe(
            Program.init(function* () {
              yield* Deferred.succeed(entered, undefined);
              yield* Deferred.await(gate);
            }),
          );
          const process = durable
            ? yield* ProcessLedger.recoverOn(host.book, { place, programs: [program, blocking] })
            : host.process;
          const ready = yield* Effect.forkChild(
            process.startChild({ name: address, program: blocking }, { id: "other" }),
          );
          yield* Deferred.await(entered);
          const start = summon(request, draw.id).pipe(Effect.provideService(Process, process));
          expect(yield* Effect.flip(start)).toMatchObject({ reason: "unconfirmed" });
          yield* Deferred.succeed(gate, undefined);
          expect((yield* Fiber.join(ready))._tag).toBe("started");
          yield* process.terminateChild(address, { id: "release" });
          expect(yield* process.whereis(address)).toEqual(Option.none());
          expect((yield* view).agentsFor(human)).toMatchObject([{ id: draw.id }]);
          const answer = yield* start;
          expect(answer._tag).toBe("started");
          expect(Option.getOrThrow(yield* process.whereis(address))).toMatchObject({
            id: answer.id,
            pid: answer.pid,
          });
          expect((yield* changes).map((row) => row.type)).toEqual(["created", "joined"]);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "H2 an unfinished summon dies with its cause and replays the same key while refusals stay saved",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const cut of ["request", "receipt", "pending", "view", "final", "join"] as const) {
        yield* Effect.gen(function* () {
          const { book, request, process, summonInStep, stop, address, members } =
            yield* setup(draw);
          const trigger = Schema.TaggedStruct("test", {});
          const final = cut === "final" || cut === "join";
          const refusal = cut === "join" ? "IdentityUnavailable" : "SummonRefused";
          const unavailable = new IdentityUnavailable({ reason: lost });
          const results: string[] = [];
          const keys: string[] = [];
          const later = Tool.make("later", {
            parameters: Schema.Void,
            execute: (_, key) =>
              Effect.sync(() => {
                keys.push(key);
              }),
          });
          const host = Program.make("host").pipe(
            Program.inputs(trigger, function* () {
              const answer = yield* summonInStep(request).pipe(Effect.result);
              results.push(answer._tag === "Success" ? answer.success._tag : answer.failure._tag);
              if (cut === "join" && results.length === 1 && answer._tag === "Failure")
                expect(answer.failure).toBe(unavailable);
              yield* later(undefined);
              if (final && results.length === 1) return yield* Effect.die("cut after refusal");
            }),
          );
          const delivery = Program.DeliveryId.make("line" + draw.n);
          const agent = AgentId.make("tool-1:" + delivery);
          let writes = 0;
          const broken = Ledger.of({
            ...book,
            transaction: (step) =>
              ++writes === (cut === "request" ? 1 : 2) ? Effect.fail(lost) : book.transaction(step),
          });
          const partial = cut === "request" || cut === "receipt";
          let reads = 0;
          let attempts = 0;
          const observed = Process.of({
            ...process,
            startChild: (child, call) => {
              attempts++;
              return process.startChild(child, call);
            },
          });
          const send = host()(
            Stream.make(Program.deliver(trigger.make({}), { id: delivery })),
          ).pipe(
            Stream.runDrain,
            Effect.provideService(Ledger, partial ? broken : book),
            Effect.provideService(Membership, {
              ...members,
              view: Effect.suspend(() =>
                cut === "view" && ++reads === 2 ? Effect.fail(unavailable) : members.view,
              ),
              submit: cut === "join" ? () => Effect.fail(unavailable) : members.submit,
            }),
            Effect.provideService(
              Process,
              cut !== "pending" && cut !== "final"
                ? process
                : {
                    ...process,
                    startChild: () =>
                      Effect.succeed(
                        cut === "pending"
                          ? { _tag: "already_present" }
                          : { _tag: "not_started", reason: { _tag: "error", class: "Refused" } },
                      ),
                  },
            ),
          );
          const exit = yield* Effect.exit(send);
          if (Exit.isSuccess(exit)) return expect.fail("the first step must stop");
          expect(Cause.hasDies(exit.cause)).toBe(true);
          const defect = Cause.squash(exit.cause);
          if (partial) {
            if (!Schema.is(AgentsUnavailable)(defect))
              return expect.fail("expected AgentsUnavailable");
            expect(defect.reason).toBe(lost);
            expect(defect.cause).toBe(lost);
          } else if (cut === "pending") {
            expect(defect).toMatchObject({ _tag: "SummonRefused", reason: "unconfirmed" });
          } else if (cut === "view") {
            expect(defect).toBe(unavailable);
          } else expect(defect).toBe("cut after refusal");
          expect(results).toEqual(final ? [refusal] : []);
          expect(keys).toEqual(final ? ["tool-2:" + delivery] : []);
          const journal = JSON.stringify(yield* rows("journal/host"));
          expect(journal.includes("agents.program.summon")).toBe(final);
          expect(yield* rows("agents/summons")).toHaveLength(0);
          const before = yield* process.whereis(address);
          expect(Option.isSome(before)).toBe(cut === "receipt");
          yield* host()(Stream.empty).pipe(
            Stream.runDrain,
            Effect.provideService(Process, observed),
          );
          expect(results).toEqual(final ? [refusal, refusal] : ["started"]);
          expect(keys).toEqual(["tool-2:" + delivery]);
          expect(attempts).toBe(final ? 0 : 1);
          if (final) return;
          const live = Option.getOrThrow(yield* process.whereis(address));
          if (Option.isSome(before)) expect(live).toEqual(before.value);
          expect((yield* rows("agents/summons")).map((row) => row.body)).toEqual([
            { agent, name: address, id: live.id, pid: live.pid },
          ]);
          yield* stop(agent);
          expect(yield* process.whereis(address)).toEqual(Option.none());
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);
