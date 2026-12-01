import { expect, it } from "@effect/vitest";
import { Effect, HashMap, Layer, Option, Result } from "effect";
import { Filter } from "./ChangeRequest.ts";
import { failureWord, plain, SEED, scene, withMost, worldFrom } from "./CodeHost.test-support.ts";
import { CodeHost } from "./CodeHost.ts";
import { HOST_SETTINGS_LAWS, hostSettings, type HostSettingsSubject, lawsRun } from "./CodeHostTest.ts";
import { hostSettingsDraw, hostSettingsWorld } from "./HostSettings.test-support.ts";
import { HostSettings } from "./HostSettings.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { Read } from "./Read.ts";

const layer = (host: MemoryHost.Host) => MemoryHost.layer(host, withMost(10));
const subject: HostSettingsSubject<MemoryHost.MemoryHost> = {
  host: () => layer(MemoryHost.empty),
  read: MemoryHost.hostSettings,
  set: (repository, value) =>
    Effect.orDie(MemoryHost.update((host) => Result.succeed(MemoryHost.setHostSettings(host, repository, value)))),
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
        MemoryHost.update((host) => Result.succeed(MemoryHost.fail(host, "changeRequests", legacyFailure))),
      );
      for (const error of failures) {
        yield* subject.fail(Option.some(error));
        for (const path of [repository, missing]) {
          expect(yield* Effect.flip(subject.read(path))).toBe(error);
        }
        yield* subject.fail(Option.none());
        const legacy = CodeHost.use((host) => host.get(Read.changeRequests(repository, new Filter({}))));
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
      const { repository, missing, current, changed, failures } = hostSettingsWorld(drawn);
      const changes = worldFrom(changeDrawn);
      const request = Option.getOrThrow(
        Option.fromNullishOr(changes.held.find((each) => each.id.repository === changes.repository)),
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
      const seed = MemoryHost.setHostSettings(initial, repository, submitted);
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
          expect(failureWord(yield* Effect.flip(subject.read(absent)))).toBe("HostRefused missing");
        }
        yield* subject.set(repository, new HostSettings(changed));
        expect({ ...(yield* subject.read(repository)) }).toStrictEqual(changed);
        expect(HashMap.get(seed.hostSettings, repository)).toEqual(Option.some(stored));
        expect({ ...stored }).toStrictEqual(current);
        for (const error of failures) {
          yield* subject.fail(Option.some(error));
          const list = yield* CodeHost.use((host) => host.get(Read.changeRequests(changes.repository, new Filter({}))));
          expect(list.map(plain)).toEqual([plain(request)]);
          expect({ ...(yield* subject.read(repository).pipe(Effect.provideContext(second))) }).toStrictEqual(current);
        }
      }).pipe(Effect.provideContext(first));
    }),
  run,
);
