import { expect, it } from "@effect/vitest";
import {
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  HashMap,
  Layer,
  Option,
  Result,
  Scheduler,
  Stream,
  Tracer,
} from "effect";

import { Filter } from "./ChangeRequest.ts";
import {
  failureWord,
  path,
  plain,
  SEED,
  scene,
  traced,
  withMost,
  worldFrom,
} from "./CodeHost.test-support.ts";
import { CodeHost } from "./CodeHost.ts";
import {
  HOST_SETTINGS_LAWS,
  hostSettings,
  type HostSettingsSubject,
  lawsRun,
} from "./CodeHostTest.test-support.ts";
import type { ReadError } from "./Errors.ts";
import { hostSettingsDraw, hostSettingsWorld } from "./HostSettings.test-support.ts";
import { HostSettings } from "./HostSettings.ts";
import { checkSettingsSpan } from "./HostSettingsTest.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { Read } from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";

/** The two ways to watch the memory host: its own entry point's, and the root service's. */
const watchers: ReadonlyArray<
  <A>(read: Read<A>) => Stream.Stream<A, ReadError, MemoryHost.MemoryHost | CodeHost>
> = [MemoryHost.watch, (read) => Stream.unwrap(CodeHost.useSync((host) => host.watch(read)))];

const layer = (host: MemoryHost.Host) => MemoryHost.layer(host, withMost(10));
const subject: HostSettingsSubject<MemoryHost.MemoryHost> = {
  host: () => layer(MemoryHost.empty),
  set: (repository, value) =>
    Effect.orDie(
      MemoryHost.update((host) =>
        Result.succeed(MemoryHost.setHostSettings(host, repository, value)),
      ),
    ),
  fail: (error) =>
    Effect.orDie(
      MemoryHost.update((host) =>
        Result.succeed(
          Option.match(error, {
            onNone: () => MemoryHost.answer(host, "hostSettings"),
            onSome: (failure) => MemoryHost.fail(host, "hostSettings", failure),
          }),
        ),
      ),
    ),
};

const read = (repository: RepositoryPath) =>
  CodeHost.use((host) => host.get(Read.hostSettings(repository)));

const runs = 100;
const run = { arbitrary: { runs, seed: SEED } };
const suiteName = "memory host settings";
hostSettings(suiteName, subject, { runs, timeout: 5000 });

it("HS8 scenario: the memory host completes each shared host settings law", () => {
  expect(HOST_SETTINGS_LAWS).toEqual(["HS3", "HS4", "HS5"]);
  expect(lawsRun(suiteName)).toEqual(HOST_SETTINGS_LAWS);
});

it.effect.prop(
  "HS4 memory returns the very injected failure, and clearing settings failure leaves other reads alone",
  { drawn: hostSettingsDraw },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { repository, missing, current, failures } = hostSettingsWorld(drawn);
      yield* subject.set(repository, new HostSettings(current));
      const [legacyFailure] = failures;
      yield* Effect.orDie(
        MemoryHost.update((host) =>
          Result.succeed(MemoryHost.fail(host, "changeRequests", legacyFailure)),
        ),
      );
      for (const error of failures) {
        yield* subject.fail(Option.some(error));
        for (const path of [repository, missing]) {
          expect(yield* Effect.flip(read(path))).toBe(error);
          expect(yield* Effect.flip(MemoryHost.hostSettings(path))).toBe(error);
        }
        yield* subject.fail(Option.none());
        const legacy = CodeHost.use((host) =>
          host.get(Read.changeRequests(repository, new Filter({}))),
        );
        expect(yield* Effect.flip(legacy)).toBe(legacyFailure);
      }
    }).pipe(Effect.provide(layer(MemoryHost.empty))),
  run,
);

it.effect.prop(
  "HS6 memory settings are copied and frozen, isolated from older hosts, other builds, git and change requests",
  { drawn: hostSettingsDraw, changeDrawn: scene },
  ({ drawn, changeDrawn }) =>
    Effect.gen(function* () {
      const { repository, twin, missing, current, changed, failures } = hostSettingsWorld(drawn);
      const changes = worldFrom(changeDrawn);
      const request = Option.getOrThrow(
        Option.fromNullishOr(
          changes.held.find((each) => each.id.repository === changes.repository),
        ),
      );

      const withChange = Result.getOrThrow(MemoryHost.add(MemoryHost.empty, request));
      const withCommit = Result.getOrThrow(
        MemoryHost.hold(withChange, missing, request.newest, {
          parents: [],
          files: new Map(),
          message: "seed",
        }),
      );
      const initial = Result.getOrThrow(
        MemoryHost.point(withCommit, missing, current.defaultBranch, Option.some(request.newest)),
      );
      const submitted = new HostSettings(current);
      const seed = MemoryHost.setHostSettings(
        MemoryHost.setHostSettings(initial, repository, submitted),
        twin,
        new HostSettings(changed),
      );
      expect(HashMap.isEmpty(initial.hostSettings)).toBe(true);
      const stored = Option.getOrThrow(HashMap.get(seed.hostSettings, repository));
      expect(stored).not.toBe(submitted);
      expect(stored).toBeInstanceOf(HostSettings);
      expect(Object.isFrozen(stored)).toBe(true);
      expect({ ...stored }).toStrictEqual(current);

      const fromSeed = layer(seed);
      const first = yield* Layer.build(fromSeed);
      const second = yield* Layer.build(fromSeed);
      yield* Effect.gen(function* () {
        for (const absent of [missing, changes.repository]) {
          expect(failureWord(yield* Effect.flip(read(absent)))).toBe("HostRefused missing");
        }
        const earlier = yield* read(repository);
        expect({ ...(yield* read(twin)) }).toStrictEqual(changed);
        yield* subject.set(repository, new HostSettings(changed));
        expect({ ...(yield* read(repository)) }).toStrictEqual(changed);
        expect({ ...earlier }).toStrictEqual(current);
        yield* subject.set(twin, new HostSettings(current));
        expect({ ...(yield* read(repository)) }).toStrictEqual(changed);
        expect({ ...(yield* MemoryHost.hostSettings(twin)) }).toStrictEqual(current);
        expect(HashMap.get(seed.hostSettings, repository)).toEqual(Option.some(stored));
        expect({ ...stored }).toStrictEqual(current);
        for (const error of failures) {
          yield* subject.fail(Option.some(error));
          const list = yield* CodeHost.use((host) =>
            host.get(Read.changeRequests(changes.repository, new Filter({}))),
          );
          expect(list.map(plain)).toEqual([plain(request)]);
          expect({
            ...(yield* read(repository).pipe(Effect.provideContext(second))),
          }).toStrictEqual(current);
        }
      }).pipe(Effect.provideContext(first));
    }),
  run,
);

it.effect.prop(
  "HS5 a memory settings watch, through the memory entry point and through the root service, returns its values and original failure but keeps neither in its span",
  { drawn: hostSettingsDraw },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { repository, missing, current, changed, failures, branchMarker, causeMarker } =
        hostSettingsWorld(drawn);
      for (const watching of watchers) {
        const watch = watching(Read.hostSettings(repository));
        const value = new HostSettings(current);
        const checkWatchSpan = (
          path: RepositoryPath,
          spans: ReadonlyArray<Tracer.NativeSpan>,
          outcome: "Success" | "Failure",
        ) => {
          expect(spans.map((span) => span.name)).toEqual(["codehost.watch"]);
          for (const span of spans) {
            checkSettingsSpan(
              span,
              { "kalfa.codehost.read": "hostSettings", "kalfa.codehost.repository": path },
              [branchMarker, causeMarker],
              outcome,
            );
          }
        };
        // The unreadable fixture carries a hidden diagnostic.
        for (const error of [...failures].reverse()) {
          yield* subject.set(repository, value);
          const rejected = yield* traced(
            Effect.scoped(
              Effect.gen(function* () {
                const pull = yield* Stream.toPull(watch);
                expect(yield* pull).toEqual([value]);
                const next = new HostSettings(changed);
                yield* subject.set(repository, next);
                expect(yield* pull).toEqual([next]);
                yield* subject.fail(Option.some(error));
                expect(yield* Effect.flip(pull)).toBe(error);
                yield* subject.fail(Option.none());
                expect(yield* Effect.flip(pull)).toBe(error);
              }),
            ),
          );
          checkWatchSpan(repository, rejected.spans, "Failure");
        }
        const stopped = yield* traced(Stream.runHead(watch));
        expect(stopped.answer).toEqual(Option.some(new HostSettings(changed)));
        checkWatchSpan(repository, stopped.spans, "Success");
        const absent = yield* traced(
          Effect.flip(Stream.runHead(watching(Read.hostSettings(missing)))),
        );
        expect(failureWord(absent.answer)).toBe("HostRefused missing");
        checkWatchSpan(missing, absent.spans, "Failure");
      }
    }).pipe(Effect.provide(layer(MemoryHost.empty))),
  run,
);

it.effect(
  "HS5 scenario: interruption at a scheduler yield stays out of the direct memory settings span",
  () =>
    Effect.gen(function* () {
      const repository = path("Probe/Project");
      const base = yield* Scheduler.Scheduler;
      let yielded = false;
      const scheduler: Scheduler.Scheduler = {
        executionMode: base.executionMode,
        makeDispatcher: () => base.makeDispatcher(),
        // Force a scheduler yield inside a read that otherwise has no blocking I/O.
        shouldYield: (fiber) => {
          const span = Option.getOrUndefined(Context.getOption(fiber.context, Tracer.ParentSpan));
          if (yielded || span?._tag !== "Span" || span.name !== "codehost.hostSettings")
            return base.shouldYield(fiber);
          yielded = true;
          queueMicrotask(() => {
            Effect.runFork(Fiber.interrupt(fiber));
          });
          return true;
        },
      };
      const observation = yield* traced(
        Effect.gen(function* () {
          const read = MemoryHost.hostSettings(repository).pipe(
            Effect.provideService(Scheduler.Scheduler, scheduler),
          );
          const fiber = yield* Effect.forkChild(read);
          return yield* Fiber.await(fiber);
        }),
      );
      expect(Exit.hasInterrupts(observation.answer)).toBe(true);
      expect(observation.spans.map((span) => span.name)).toEqual(["codehost.hostSettings"]);
      for (const span of observation.spans) {
        checkSettingsSpan(span, { "kalfa.codehost.repository": repository }, [], "Success");
      }
    }).pipe(Effect.provide(layer(MemoryHost.empty))),
);

it.effect.prop(
  "HS5 the direct memory settings read still traces only the exact path and completes without a payload",
  { drawn: hostSettingsDraw },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { repository, missing, current, failures, branchMarker, causeMarker } =
        hostSettingsWorld(drawn);
      yield* subject.set(repository, new HostSettings(current));
      const observe = (path: RepositoryPath) =>
        Effect.gen(function* () {
          const direct = yield* traced(Effect.exit(MemoryHost.hostSettings(path)));
          expect(direct.spans.map((span) => span.name)).toEqual(["codehost.hostSettings"]);
          for (const span of direct.spans) {
            checkSettingsSpan(
              span,
              { "kalfa.codehost.repository": path },
              [branchMarker, causeMarker],
              "Success",
            );
          }
          return direct.answer;
        });
      expect(yield* observe(repository)).toEqual(Exit.succeed(new HostSettings(current)));
      const absent = yield* observe(missing);
      expect(
        Exit.isFailure(absent) && failureWord(Result.getOrThrow(Cause.findError(absent.cause))),
      ).toBe("HostRefused missing");
      for (const error of failures) {
        yield* subject.fail(Option.some(error));
        for (const path of [repository, missing]) {
          const rejected = yield* observe(path);
          expect(
            Exit.isFailure(rejected) && Result.getOrThrow(Cause.findError(rejected.cause)),
          ).toBe(error);
        }
      }
    }).pipe(Effect.provide(layer(MemoryHost.empty))),
  run,
);
