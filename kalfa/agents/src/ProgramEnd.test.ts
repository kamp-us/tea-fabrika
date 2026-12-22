import { expect, it } from "@effect/vitest";
import { AgentId, IdentityUnavailable, Membership } from "@kalfa/identity";
import { StorageFailed } from "@kalfa/ledger";
import { Process, Program, Supervisor } from "@kalfa/program";
import { Deferred, Effect, Fiber, Option, Redacted, Schedule, Schema } from "effect";
import { TestClock } from "effect/testing";

import {
  calls,
  changes,
  first,
  homeOf,
  inputs,
  rows,
  runs,
  second,
  services,
  setup,
  view,
} from "./Program.test-support.ts";

const step = Schema.TaggedStruct("step", {});
const settle = Effect.forEach(Array.from({ length: 100 }), () => Effect.yieldNow, {
  discard: true,
});

it.effect.prop(
  "F stop waits and kill interrupts the current life or cancels its restart",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const ending of ["stop", "kill"] as const) {
        for (const at of ["held", "owed", "restarted", "racing"] as const) {
          yield* Effect.gen(function* () {
            const host = yield* setup(draw);
            const { request, process, summon, address, human } = host;
            const entered = yield* Deferred.make<void>();
            const gate = yield* Deferred.make<void>();
            let runs = 0;
            let finished = false;
            const supervisor = yield* Supervisor;
            const child = Program.make("agent").pipe(
              Program.inputs(step, function* () {
                runs++;
                if (at !== "held" && runs === 1) return yield* Effect.die("crash");
                if (at !== "held" && runs === 2) return;
                yield* Deferred.succeed(entered, undefined);
                yield* Deferred.await(gate);
                finished = true;
              }),
              Program.supervise({ restart: Schedule.spaced("1 second") }),
            );
            const initial = yield* summon(request, draw.id).pipe(
              Effect.provideService(Process, {
                ...process,
                startChild: (spec, call) =>
                  process
                    .startChild({ name: spec.name, program: child }, call)
                    .pipe(Effect.provideService(Supervisor, supervisor)),
              }),
            );
            yield* process.send(address, step.make({}), { id: "send" });
            yield* settle;
            const restart = Effect.gen(function* () {
              expect(yield* process.whereis(address)).toEqual(Option.none());
              yield* TestClock.adjust("1 second");
              yield* process.send(address, step.make({}), { id: "after" });
              yield* Deferred.await(entered);
              const live = Option.getOrThrow(yield* process.whereis(address));
              expect(live.id).toBe(initial.id);
              expect(live.pid).not.toBe(initial.pid);
            });
            if (at === "restarted") yield* restart;
            if (at === "held") yield* Deferred.await(entered);
            if (at === "owed") expect(yield* process.whereis(address)).toEqual(Option.none());
            const end = yield* Effect.forkChild(
              host[ending](draw.id).pipe(
                Effect.provideService(Process, {
                  ...process,
                  terminateChild: (target, call) =>
                    Effect.gen(function* () {
                      expect(target).toEqual({ name: address, id: initial.id });
                      if (at === "racing") yield* restart;
                      expect((yield* view).agentsFor(human)).toHaveLength(1);
                      yield* process.terminateChild(target, call);
                      expect(yield* process.whereis(address)).toEqual(Option.none());
                      expect((yield* view).agentsFor(human)).toHaveLength(1);
                    }),
                }),
              ),
            );
            yield* settle;
            const gentle = ending === "stop" && at !== "owed";
            if (gentle) {
              expect(end.pollUnsafe()).toBeUndefined();
              expect((yield* view).agentsFor(human)).toHaveLength(1);
              yield* Deferred.succeed(gate, undefined);
            }
            yield* settle;
            expect(end.pollUnsafe()).toBeDefined();
            yield* Fiber.join(end);
            expect(finished).toBe(gentle);
            yield* TestClock.adjust("2 seconds");
            expect(runs).toBe(at === "held" || at === "owed" ? 1 : 3);
            expect(yield* process.whereis(address)).toEqual(Option.none());
            expect((yield* view).agentsFor(human)).toHaveLength(0);
            expect((yield* changes).map((row) => row.type)).toEqual(["created", "joined", "left"]);
          }).pipe(Effect.provide(services));
        }
      }
    }),
  runs,
);

it.effect.prop(
  "G an ending leaves once, resists wrong owners and never follows a reused name",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { request, addOther, process, summon, kill, stop, address, human, members } =
        yield* setup(draw);
      yield* addOther;
      const original = yield* summon(request, draw.id);
      const wrongOwner = calls(
        first,
        homeOf({ name: "other", pid: Process.Pid.make("0d0b7a7e-55a4-4d55-9f55-0b1f8d2c7e02") }),
      );
      for (const end of ["stop", "kill"] as const) {
        expect(yield* Effect.flip(wrongOwner[end](draw.id))).toMatchObject({ _tag: "NotChild" });
        expect(yield* Effect.flip(calls(second)[end](draw.id))).toMatchObject({
          reason: "OtherHuman",
        });
        expect(Option.getOrThrow(yield* process.whereis(address)).pid).toBe(original.pid);
      }
      const failure = new IdentityUnavailable({
        reason: new StorageFailed({ cause: Redacted.make(draw.text) }),
      });
      expect(
        yield* Effect.flip(
          stop(draw.id).pipe(
            Effect.provideService(Membership, {
              ...members,
              submit: () => Effect.fail(failure),
            }),
          ),
        ),
      ).toBe(failure);
      expect(yield* process.whereis(address)).toEqual(Option.none());
      expect((yield* view).agentsFor(human)).toHaveLength(1);
      yield* Effect.all([stop(draw.id), kill(draw.id)], { concurrency: "unbounded" });
      expect((yield* changes).filter((row) => row.type === "left")).toHaveLength(1);
      expect((yield* view).agentsFor(human)).toHaveLength(0);
      const fresh = AgentId.make(draw.id === "fresh" ? "another" : "fresh");
      const next = yield* summon(request, fresh);
      expect(next.id).not.toBe(original.id);
      expect(next.pid).not.toBe(original.pid);
      expect((yield* rows("journal/" + address + "#" + next.id)).map((row) => row.type)).toEqual(
        (yield* rows("journal/" + address + "#" + original.id)).map((row) => row.type),
      );
      expect(yield* summon(request, draw.id)).toEqual({ ...original, _tag: "already_started" });
      yield* stop(draw.id);
      yield* kill(draw.id);
      expect(Option.getOrThrow(yield* process.whereis(address)).pid).toBe(next.pid);
      expect((yield* view).agentsFor(human)).toMatchObject([{ id: fresh }]);
      yield* Effect.all([stop(fresh), kill(fresh)], { concurrency: "unbounded" });
      expect((yield* changes).filter((row) => row.type === "left")).toHaveLength(2);
    }).pipe(Effect.provide(services)),
  runs,
);
