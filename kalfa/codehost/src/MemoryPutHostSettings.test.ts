import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Layer, Option, Result, Schema } from "effect";
import { failureWord, SEED, withMost } from "./CodeHost.test-support.ts";
import { lawsRun, PUT_HOST_SETTINGS_LAWS, putHostSettings, type PutHostSettingsSubject } from "./CodeHostTest.ts";
import { HostRefused, HostUnavailable } from "./Errors.ts";
import { hostSettingsDraw, hostSettingsPutWorld, type HostSettingsPutSeed } from "./HostSettings.test-support.ts";
import { HostSettings } from "./HostSettings.ts";
import * as MemoryHost from "./MemoryHost.ts";

const seeded = ({ repository, twin, current, neighbor, missing }: HostSettingsPutSeed) => {
  const withSettings = MemoryHost.setHostSettings(
    MemoryHost.setHostSettings(MemoryHost.empty, repository, new HostSettings(current)),
    twin,
    new HostSettings(neighbor),
  );
  const commit = CommitId.make("1".repeat(40));
  const withCommit = Result.getOrThrow(
    MemoryHost.hold(withSettings, missing, commit, {
      parents: [],
      files: new Map(),
      message: "seed",
    }),
  );
  return Result.getOrThrow(MemoryHost.point(withCommit, missing, current.defaultBranch, Option.some(commit)));
};
const layer = (seed: MemoryHost.Host) => MemoryHost.layer(seed, withMost(10));
const subject: PutHostSettingsSubject<MemoryHost.MemoryHost> = {
  host: (seed) => layer(seeded(seed)),
  read: MemoryHost.hostSettings,
  put: MemoryHost.putHostSettings,
  refuse: (error) => Effect.orDie(MemoryHost.update((host) => Result.succeed({ ...host, hostSettingsRefusal: error }))),
};
const runs = runsFor({ fast: 20, full: 100 });
const run = { arbitrary: { runs, seed: SEED } };
const draws = { drawn: hostSettingsDraw };
const suiteName = "memory put host settings";
putHostSettings(suiteName, subject, { runs, timeout: 5000 });

it("HP5 scenario: the memory host completes each shared put host settings law", () => {
  expect(PUT_HOST_SETTINGS_LAWS).toEqual(["HP1", "HP2", "HP4"]);
  expect(lawsRun(suiteName)).toEqual(PUT_HOST_SETTINGS_LAWS);
});

it.effect.prop(
  "HP1 memory stores the frozen answer without changing its seed or another build",
  draws,
  ({ drawn }) =>
    Effect.gen(function* () {
      const { seed, changed } = hostSettingsPutWorld(drawn);
      const { repository, current } = seed;
      const original = seeded(seed);
      const fromSeed = layer(original);
      const first = yield* Layer.build(fromSeed);
      const second = yield* Layer.build(fromSeed);
      const earlier = yield* subject.read(repository).pipe(Effect.provideContext(first));
      const answer = yield* subject.put(repository, changed).pipe(Effect.provideContext(first));
      const held = yield* subject.read(repository).pipe(Effect.provideContext(first));
      expect(held).toBe(answer);
      expect(Object.isFrozen(answer)).toBe(true);
      expect({ ...answer }).toStrictEqual(changed);
      expect(Object.isFrozen(earlier)).toBe(true);
      expect({ ...earlier }).toStrictEqual(current);
      expect(yield* subject.read(repository).pipe(Effect.provideContext(second))).toBe(earlier);
      for (const patch of [{}, changed]) {
        expect(yield* subject.put(repository, patch).pipe(Effect.provideContext(first))).toBe(answer);
      }
      const rebuilt = yield* subject.read(repository).pipe(Effect.provide(layer(original)));
      expect(rebuilt).toBe(earlier);
    }),
  run,
);

it.effect.prop(
  "HP2 memory retains the exact host on either put failure",
  draws,
  ({ drawn }) => {
    const { seed, changed } = hostSettingsPutWorld(drawn);
    return Effect.gen(function* () {
      const error = new HostRefused({ reason: "denied" });
      yield* subject.refuse(Option.some(error));
      const prior = yield* MemoryHost.get;
      expect(failureWord(yield* Effect.flip(subject.put(seed.missing, changed)))).toBe("HostRefused missing");
      expect(yield* MemoryHost.get).toBe(prior);
      expect(yield* Effect.flip(subject.put(seed.repository, changed))).toBe(error);
      expect(yield* MemoryHost.get).toBe(prior);
    }).pipe(Effect.provide(subject.host(seed)));
  },
  run,
);

it.effect.prop(
  "HP3 a put owns its patch, rejects malformed fields at construction and ignores read failure",
  draws,
  ({ drawn }) => {
    const { seed, changed, causeMarker } = hostSettingsPutWorld(drawn);
    const { repository, current } = seed;
    return Effect.gen(function* () {
      const error = new HostUnavailable({});
      yield* Effect.orDie(MemoryHost.update((host) => Result.succeed(MemoryHost.fail(host, "hostSettings", error))));
      const prior = yield* MemoryHost.get;
      for (const invalid of [
        { ...changed, autoMerge: undefined },
        { ...changed, autoMerge: String(changed.autoMerge) },
        { ...changed, defaultBranch: causeMarker },
      ]) {
        expect(() => {
          Reflect.apply(MemoryHost.putHostSettings, undefined, [repository, invalid]);
        }).toThrow(Schema.SchemaError);
        expect(yield* MemoryHost.get).toBe(prior);
      }
      const patch = { autoMerge: changed.autoMerge };
      const put = subject.put(repository, patch);
      patch.autoMerge = current.autoMerge;
      expect(yield* MemoryHost.get).toBe(prior);
      const expected = { ...current, autoMerge: changed.autoMerge };
      expect({ ...(yield* put) }).toStrictEqual(expected);
      expect(yield* Effect.flip(subject.read(repository))).toBe(error);
      yield* Effect.orDie(MemoryHost.update((host) => Result.succeed(MemoryHost.answer(host, "hostSettings"))));
      expect({ ...(yield* subject.read(repository)) }).toStrictEqual(expected);
    }).pipe(Effect.provide(subject.host(seed)));
  },
  run,
);
