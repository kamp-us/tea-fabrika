import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Layer, Option, Redacted, Result, Schema } from "effect";
import { Filter } from "./ChangeRequest.ts";
import { failureWord, SEED, traced, withMost } from "./CodeHost.test-support.ts";
import { CodeHost, HostSettingsWriter } from "./CodeHost.ts";
import {
  type HostSettingsPutSeed,
  lawsRun,
  PUT_HOST_SETTINGS_LAWS,
  putHostSettings as putHostSettingsLaws,
  type PutHostSettingsSubject,
} from "./CodeHostTest.ts";
import { HostRefused, SettingRefused, TooMany, type ReadError } from "./Errors.ts";
import { hostSettingsDraw, hostSettingsPutWorld, hostSettingsWorld } from "./HostSettings.test-support.ts";
import { HostSettings, putHostSettings } from "./HostSettings.ts";
import { checkSettingsSpan } from "./HostSettingsTest.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { Read } from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import { Write } from "./Write.ts";

const seeded = ({
  repository,
  twin,
  neighbor,
  current,
  twinSettings,
  neighborSettings,
  missing,
}: HostSettingsPutSeed) => {
  const withSettings = MemoryHost.setHostSettings(
    MemoryHost.setHostSettings(
      MemoryHost.setHostSettings(MemoryHost.empty, repository, new HostSettings(current)),
      twin,
      new HostSettings(twinSettings),
    ),
    neighbor,
    new HostSettings(neighborSettings),
  );
  const commit = CommitId.make("1".repeat(40));
  const withCommit = Result.getOrThrow(
    MemoryHost.hold(withSettings, missing, commit, { parents: [], files: new Map(), message: "seed" }),
  );
  return Result.getOrThrow(MemoryHost.point(withCommit, missing, current.defaultBranch, Option.some(commit)));
};
const layer = (seed: MemoryHost.Host) => MemoryHost.layer(seed, withMost(10));
const subject: PutHostSettingsSubject<MemoryHost.MemoryHost> = {
  host: (seed) => layer(seeded(seed)),
  refuse: (error) => Effect.orDie(MemoryHost.update((host) => Result.succeed({ ...host, hostSettingsRefusal: error }))),
};
const read = (repository: RepositoryPath) => CodeHost.use((host) => host.get(Read.hostSettings(repository)));
const changeReadFault = (name: "hostSettings" | "changeRequests", error?: ReadError) =>
  Effect.orDie(
    MemoryHost.update((host) =>
      Result.succeed(error === undefined ? MemoryHost.answer(host, name) : MemoryHost.fail(host, name, error)),
    ),
  );

const runs = runsFor({ fast: 25, full: 100 });
const run = { arbitrary: { runs, seed: SEED } };
const draws = { drawn: hostSettingsDraw };
const suiteName = "memory put host settings";
putHostSettingsLaws(suiteName, subject, { runs, timeout: 5000 });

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
      yield* Effect.gen(function* () {
        const earlier = yield* read(repository);
        const borrowed = yield* HostSettingsWriter;
        const answer = yield* putHostSettings(repository, changed).pipe(
          Effect.provideService(HostSettingsWriter, borrowed),
          Effect.provideContext(second),
        );
        const held = yield* read(repository);
        expect(held).toBe(answer);
        expect(Object.isFrozen(answer)).toBe(true);
        expect({ ...answer }).toStrictEqual(changed);
        expect({ ...held }).toStrictEqual(changed);
        expect(Object.isFrozen(earlier)).toBe(true);
        expect({ ...earlier }).toStrictEqual(current);
        expect(yield* read(repository).pipe(Effect.provideContext(second))).toBe(earlier);
        const updated = yield* MemoryHost.get;
        expect(updated.repositories).toBe(original.repositories);
        for (const patch of [{}, changed, { autoMerge: changed.autoMerge }, { defaultBranch: changed.defaultBranch }]) {
          expect(yield* putHostSettings(repository, patch), "no-op reply").toBe(held);
          expect(yield* read(repository), "no-op public read").toBe(held);
          expect(yield* MemoryHost.get, "no-op host").toBe(updated);
        }
        const patch = { autoMerge: current.autoMerge };
        const expected = { ...changed, ...patch };
        const singleReply = yield* putHostSettings(repository, patch);
        const singleHeld = yield* read(repository);
        expect({ ...singleReply }).toStrictEqual(expected);
        expect({ ...singleHeld }).toStrictEqual(expected);
        expect(Object.isFrozen(singleReply), "one-field reply").toBe(true);
        expect(Object.isFrozen(singleHeld), "one-field public read").toBe(true);
        expect(singleHeld).toBe(singleReply);
        expect({ ...held }).toStrictEqual(changed);
        expect(yield* read(repository).pipe(Effect.provide(layer(original)))).toBe(earlier);
      }).pipe(Effect.provideContext(first));
    }),
  run,
);

it.effect.prop(
  "HP2 memory retains the exact host on either put failure and the control keeps its original refusal and private trace",
  draws,
  ({ drawn }) => {
    const { seed, changed, branchMarker, causeMarker } = hostSettingsPutWorld(drawn);
    return Effect.gen(function* () {
      const marker = Redacted.make(causeMarker);
      const error = new HostRefused({ reason: "denied", cause: marker });
      yield* subject.refuse(Option.some(error));
      const prior = yield* MemoryHost.get;
      expect(failureWord(yield* Effect.flip(putHostSettings(seed.missing, changed)))).toBe("HostRefused missing");
      expect(yield* MemoryHost.get).toBe(prior);
      for (const patch of [changed, {}, seed.current]) {
        expect(Schema.is(SettingRefused)(yield* Effect.flip(putHostSettings(seed.repository, patch)))).toBe(true);
        const { answer, spans } = yield* traced(Effect.flip(MemoryHost.putHostSettings(seed.repository, patch)));
        expect(answer).toBe(error);
        expect(answer.cause).toBe(marker);
        expect(spans.map((span) => span.name)).toEqual(["codehost.putHostSettings"]);
        for (const span of spans) {
          checkSettingsSpan(
            span,
            { "kalfa.codehost.repository": seed.repository },
            [branchMarker, causeMarker],
            "Success",
          );
        }
        expect(yield* MemoryHost.get).toBe(prior);
      }
    }).pipe(Effect.provide(subject.host(seed)));
  },
  run,
);

it.effect.prop(
  "HP3 put owns its patch and rejects malformed fields at construction without touching state",
  draws,
  ({ drawn }) => {
    const { seed, changed, causeMarker } = hostSettingsPutWorld(drawn);
    const { repository, twin, neighbor, missing, current, twinSettings, neighborSettings } = seed;
    return Effect.gen(function* () {
      const prior = yield* MemoryHost.get;
      for (const field of Object.keys(changed)) {
        for (const invalid of [undefined, causeMarker]) {
          const malformed = { ...changed, [field]: invalid };
          for (const construct of [Write.putHostSettings, putHostSettings, MemoryHost.putHostSettings]) {
            expect(() => Reflect.apply(construct, undefined, [repository, malformed])).toThrow(Schema.SchemaError);
          }
        }
        expect(yield* MemoryHost.get).toBe(prior);
        expect({ ...(yield* read(repository)) }).toStrictEqual(current);
        expect({ ...(yield* read(twin)) }).toStrictEqual(twinSettings);
        expect({ ...(yield* read(neighbor)) }).toStrictEqual(neighborSettings);
        expect(failureWord(yield* Effect.flip(read(missing)))).toBe("HostRefused missing");
      }
      expect(() => Reflect.apply(Write.putHostSettings, undefined, [causeMarker, changed])).toThrow(Schema.SchemaError);
      const patch = { autoMerge: changed.autoMerge };
      const expected = { ...current, ...patch };
      const put = putHostSettings(repository, patch);
      patch.autoMerge = current.autoMerge;
      expect(yield* MemoryHost.get).toBe(prior);
      expect({ ...(yield* put) }).toStrictEqual(expected);
      expect({ ...(yield* read(repository)) }).toStrictEqual(expected);
      const legacy = MemoryHost.putHostSettings(repository, patch);
      patch.autoMerge = changed.autoMerge;
      expect({ ...(yield* legacy) }).toStrictEqual(current);
      expect({ ...(yield* read(repository)) }).toStrictEqual(current);
    }).pipe(Effect.provide(subject.host(seed)));
  },
  run,
);

it.effect.prop(
  "HP3 public read faults win on held and absent paths without blocking the put or changing other faults",
  draws,
  ({ drawn }) => {
    const { seed } = hostSettingsPutWorld(drawn);
    const { repository, twin, neighbor, missing, current, twinSettings, neighborSettings } = seed;
    const { failures, causeMarker } = hostSettingsWorld(drawn);
    return Effect.gen(function* () {
      const [unavailable] = failures;
      yield* changeReadFault("changeRequests", unavailable);
      const unrelated = CodeHost.use((host) => host.get(Read.changeRequests(repository, new Filter({}))));
      let autoMerge = current.autoMerge;
      for (const error of [...failures, new TooMany({ most: drawn.word.length + 1 })]) {
        yield* changeReadFault("hostSettings", error);
        const checkFault = Effect.gen(function* () {
          for (const path of [repository, missing]) {
            const actual = yield* Effect.flip(read(path));
            expect(actual).toBe(error);
            expect(actual._tag).toBe(error._tag);
            if (actual._tag === "HostRefused") expect(actual.reason).toBe("denied");
            if (actual._tag === "HostUnreadable")
              expect(Option.map(Option.fromNullishOr(actual.cause), Redacted.value)).toEqual(Option.some(causeMarker));
            if (actual._tag === "TooMany") expect(actual.most).toBe(drawn.word.length + 1);
          }
        });
        yield* checkFault;
        autoMerge = !autoMerge;
        const expected = { ...current, autoMerge };
        expect({ ...(yield* putHostSettings(repository, { autoMerge })) }).toStrictEqual(expected);
        yield* checkFault;
        yield* changeReadFault("hostSettings");
        expect({ ...(yield* read(repository)) }).toStrictEqual(expected);
        expect({ ...(yield* read(twin)) }).toStrictEqual(twinSettings);
        expect({ ...(yield* read(neighbor)) }).toStrictEqual(neighborSettings);
        const absent = yield* Effect.flip(read(missing));
        expect(failureWord(absent)).toBe("HostRefused missing");
        expect(absent).toHaveProperty("_tag", "HostRefused");
        expect(absent).not.toHaveProperty("cause");
        expect(yield* Effect.flip(unrelated)).toBe(unavailable);
      }
    }).pipe(Effect.provide(subject.host(seed)));
  },
  run,
);
