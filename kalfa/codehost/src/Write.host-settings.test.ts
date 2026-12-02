import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Cause, Deferred, Effect, Exit, Fiber, Redacted, type Tracer } from "effect";
import { SEED, traced } from "./CodeHost.test-support.ts";
import { HostSettingsWriter } from "./CodeHost.ts";
import { HostRefused, HostUnavailable, SettingRefused, WriteMayHaveApplied, type WriteError } from "./Errors.ts";
import { hostSettingsDraw, hostSettingsPutWorld } from "./HostSettings.test-support.ts";
import { HostSettings, putHostSettings } from "./HostSettings.ts";
import { checkSettingsSpan } from "./HostSettingsTest.ts";
import { writerOf } from "./internal/write.ts";
import { postCheckScene, row } from "./PostCheck.test-support.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import { Write } from "./Write.ts";

const run = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), seed: SEED } };

const counted = (work: Effect.Effect<HostSettings, WriteError | SettingRefused>) => {
  let calls = 0;
  let starts = 0;
  return {
    writer: writerOf("putHostSettings", () => {
      calls++;
      return Effect.suspend(() => {
        starts++;
        return work;
      });
    }),
    counts: () => ({ calls, starts }),
  };
};

const checkSpan = (
  spans: ReadonlyArray<Tracer.NativeSpan>,
  repository: RepositoryPath,
  markers: ReadonlyArray<string>,
) => {
  expect(spans.map((span) => span.name)).toEqual(["codehost.putHostSettings"]);
  for (const span of spans) checkSettingsSpan(span, { "kalfa.codehost.repository": repository }, markers, "Success");
};

it.effect.prop(
  "HP3 a settings write owns a frozen ask and only its own class can dispatch it",
  { drawn: hostSettingsDraw, check: postCheckScene },
  ({ drawn, check }) =>
    Effect.gen(function* () {
      const { seed, changed } = hostSettingsPutWorld(drawn);
      const { repository } = seed;
      const patch = { autoMerge: false, allow_auto_merge: true };
      Reflect.setPrototypeOf(patch, { rebase: true });
      expect(Write.putHostSettings).toBeTypeOf("function");
      const write = Write.putHostSettings(repository, patch);
      patch.autoMerge = true;
      const reply = new HostSettings(changed);
      let calls = 0;
      const service = writerOf("putHostSettings", (ask) => {
        calls++;
        expect(ask).toStrictEqual({ repository, patch: { autoMerge: false } });
        expect(Object.isFrozen(ask)).toBe(true);
        expect(Object.isFrozen(ask.patch)).toBe(true);
        return Effect.succeed(reply);
      });
      expect(Reflect.ownKeys(write).toSorted()).toEqual(["answered", "attributes", "name"]);
      expect(write.attributes).toStrictEqual({ "kalfa.codehost.repository": repository });
      expect(write.answered(reply)).toStrictEqual({});
      for (const value of [Write, write, write.attributes, write.constructor, write.constructor.prototype, service]) {
        expect(Object.isFrozen(value)).toBe(true);
      }
      for (const wrong of [
        { ...write, ask: { repository, patch } },
        Write.postCheck(check.repository, check.head, row(check.name, "Passed")),
      ]) {
        const dispatched: ReturnType<typeof service.write> = Reflect.apply(service.write, service, [wrong]);
        const exit = yield* Effect.exit(dispatched);
        expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
        expect(calls).toBe(0);
      }
      expect(yield* service.write(write)).toBe(reply);
      expect(calls).toBe(1);
    }),
  run,
);

it.effect.prop(
  "HP4 the settings writer calls and starts its adapter once and preserves the original exit outside the span",
  { drawn: hostSettingsDraw },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { seed, changed, branchMarker, causeMarker } = hostSettingsPutWorld(drawn);
      const { repository } = seed;
      const defect = new Error(causeMarker);
      const cause = Redacted.make(causeMarker);
      const failures = [
        new HostUnavailable({ cause }),
        new HostRefused({ reason: "denied", cause }),
        new WriteMayHaveApplied({ cause }),
        new SettingRefused({}),
      ];
      const exits = [Exit.succeed(new HostSettings(changed)), ...failures.map(Exit.fail), Exit.die(defect)];
      for (const exit of exits) {
        const { writer, counts } = counted(exit);
        expect(putHostSettings).toBeTypeOf("function");
        const put = putHostSettings(repository, {}).pipe(Effect.provideService(HostSettingsWriter, writer));
        expect(counts()).toEqual({ calls: 0, starts: 0 });
        const { answer, spans } = yield* traced(Effect.exit(put));
        expect(counts()).toEqual({ calls: 1, starts: 1 });
        if (Exit.isSuccess(exit)) {
          expect(Exit.isSuccess(answer) && answer.value).toBe(exit.value);
        } else {
          expect(Exit.isFailure(answer)).toBe(true);
          if (Exit.isFailure(answer)) {
            expect(answer.cause.reasons).toHaveLength(exit.cause.reasons.length);
            for (const [index, reason] of exit.cause.reasons.entries()) {
              const actual = answer.cause.reasons[index];
              if (Cause.isFailReason(reason))
                expect(actual && Cause.isFailReason(actual) && actual.error).toBe(reason.error);
              if (Cause.isDieReason(reason))
                expect(actual && Cause.isDieReason(actual) && actual.defect).toBe(reason.defect);
            }
          }
        }
        checkSpan(spans, repository, [branchMarker, causeMarker]);
      }
    }),
  run,
);

it.effect.prop(
  "HP4 interruption after the settings adapter starts reaches the caller, not its span",
  { drawn: hostSettingsDraw },
  ({ drawn }) =>
    Effect.gen(function* () {
      const {
        seed: { repository },
        changed,
        branchMarker,
      } = hostSettingsPutWorld(drawn);
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let passedGate = false;
      const work = Effect.gen(function* () {
        yield* Deferred.succeed(started, undefined);
        yield* Deferred.await(release);
        passedGate = true;
        return new HostSettings(changed);
      });
      const { writer, counts } = counted(work);
      expect(putHostSettings).toBeTypeOf("function");
      const { answer, spans } = yield* traced(
        Effect.gen(function* () {
          const put = putHostSettings(repository, {}).pipe(Effect.provideService(HostSettingsWriter, writer));
          const fiber = yield* Effect.forkChild(put);
          yield* Deferred.await(started);
          const interruptor = yield* Effect.fiberId;
          const interrupt = yield* Effect.forkChild(Fiber.interruptAs(fiber, interruptor), { startImmediately: true });
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(interrupt);
          const exit = yield* Fiber.await(fiber);
          expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
          if (Exit.isFailure(exit)) expect(Cause.interruptors(exit.cause)).toEqual(new Set([interruptor]));
          return exit;
        }),
      );
      expect(Exit.isFailure(answer)).toBe(true);
      expect(passedGate, "the adapter does not continue through its blocked work").toBe(false);
      expect(counts()).toEqual({ calls: 1, starts: 1 });
      checkSpan(spans, repository, [branchMarker]);
    }),
  run,
);
