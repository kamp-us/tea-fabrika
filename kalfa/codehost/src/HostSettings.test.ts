import { expect, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";

import { SEED } from "./CodeHost.test-support.ts";
import { hostSettingsDraw, hostSettingsWorld } from "./HostSettings.test-support.ts";
import { HostSettings, Patch } from "./HostSettings.ts";

const fields: ReadonlyArray<keyof ReturnType<typeof hostSettingsWorld>["current"]> = [
  "mergeCommit",
  "squash",
  "rebase",
  "defaultBranch",
  "deleteSourceBranch",
  "autoMerge",
];
const draws = { drawn: hostSettingsDraw };
const run = { arbitrary: { runs: 100, seed: SEED } };

it.effect.prop(
  "HS1 host settings and patches project exactly the six fields and validate each supplied value",
  draws,
  ({ drawn }) =>
    Effect.sync(() => {
      const { current, changed, uniform } = hostSettingsWorld(drawn);
      const decode = Schema.decodeUnknownSync(HostSettings);
      const encode = Schema.encodeSync(HostSettings);
      const readPatch = Schema.decodeUnknownSync(Patch);
      const writePatch = Schema.encodeSync(Patch);
      for (const value of [current, changed, uniform(false), uniform(true)]) {
        const raw = { ...value, mergeQueue: true };
        const decoded = decode(raw);
        expect({ ...decoded }).toEqual(value);
        expect(Object.keys(decoded).toSorted()).toEqual(fields.toSorted());
        expect(encode(decoded)).toEqual(value);
        const inherited = { autoMerge: value.autoMerge };
        Reflect.setPrototypeOf(inherited, { ...value, autoMerge: !value.autoMerge });
        expect(readPatch(inherited), "only own keys decode").toStrictEqual({
          autoMerge: value.autoMerge,
        });
        expect(writePatch(inherited), "only own keys encode").toStrictEqual({
          autoMerge: value.autoMerge,
        });
        expect(readPatch(raw)).toEqual(value);
        expect(writePatch(raw)).toEqual(value);
      }
      expect(readPatch({})).toEqual({});
      expect(readPatch({ mergeQueue: false })).toEqual({});
      expect(writePatch(readPatch({ mergeQueue: false }))).toEqual({});

      const invalidValue = Schema.decodeUnknownResult(HostSettings);
      const decodePatch = Schema.decodeUnknownResult(Patch);
      const encodePatch = Schema.encodeUnknownResult(Patch);
      for (const field of fields) {
        const { [field]: omitted, ...rest } = current;
        expect(omitted).not.toBeUndefined();
        expect(Result.isFailure(invalidValue(rest)), `required: ${field}`).toBe(true);
        expect(
          Result.isFailure(encodePatch({ [field]: undefined })),
          `encode own undefined: ${field}`,
        ).toBe(true);
        expect(
          Result.isFailure(decodePatch({ [field]: undefined })),
          `decode own undefined: ${field}`,
        ).toBe(true);
        const wrong =
          field === "defaultBranch" ? [false, 1, null] : [String(current[field]), 0, 1, null];
        for (const value of wrong) {
          expect(
            Result.isFailure(invalidValue({ ...current, [field]: value })),
            `value: ${field}`,
          ).toBe(true);
          expect(Result.isFailure(decodePatch({ [field]: value })), `patch: ${field}`).toBe(true);
        }
      }
      for (const defaultBranch of ["", "HEAD", "x..y"]) {
        expect(
          Result.isFailure(invalidValue({ ...current, defaultBranch })),
          "invalid branch on value",
        ).toBe(true);
        expect(Result.isFailure(decodePatch({ defaultBranch })), "invalid branch on patch").toBe(
          true,
        );
      }
    }),
  run,
);

it.effect.prop(
  "HS2 differences report only unequal supplied fields in declaration order without editing either input",
  draws,
  ({ drawn }) =>
    Effect.sync(() => {
      const { current, changed } = hostSettingsWorld(drawn);
      // Each flag goes both ways; the two branch names differ only in case.
      for (const [held, different] of [
        [current, changed],
        [changed, current],
      ] as const) {
        const value = new HostSettings(held);
        const compare = (patch: Patch, expected: ReadonlyArray<string>) => {
          const before = { ...patch };
          expect(value.differences(patch)).toEqual(expected);
          expect(patch).toStrictEqual(before);
          expect({ ...value }).toStrictEqual(held);
        };
        compare({}, []);
        for (const field of fields) {
          compare({ [field]: held[field] }, []);
          compare({ [field]: different[field] }, [field]);
        }
        const mixed = {
          autoMerge: different.autoMerge,
          defaultBranch: held.defaultBranch,
          mergeCommit: different.mergeCommit,
          mergeQueue: true,
        };
        compare(mixed, ["mergeCommit", "autoMerge"]);
        const shuffled = {
          rebase: different.rebase,
          autoMerge: different.autoMerge,
          squash: different.squash,
          deleteSourceBranch: different.deleteSourceBranch,
          defaultBranch: different.defaultBranch,
          mergeCommit: different.mergeCommit,
        };
        compare(shuffled, fields);
        // A value inherited through the prototype was not supplied as a patch key.
        const inherited = { squash: held.squash };
        Reflect.setPrototypeOf(inherited, { autoMerge: different.autoMerge });
        compare(inherited, []);
        compare(Schema.decodeUnknownSync(Patch)(inherited), []);
      }
    }),
  run,
);
