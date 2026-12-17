// S1 and S2, the settings of `@kalfa/codehost`: `codehost.list.most` is the most change requests one list read gives, and `codehost.grant.lasts` and
// `codehost.grant.wider` bound an access grant. Each is plain data, and a setting refuses what could not be its value before any host is asked. They
// run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Setting, SettingGroup } from "@kalfa/config";
import {
  Arbitrary,
  ConfigProvider,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
} from "effect";

import { ACCEPTED_LASTS, REFUSED_LASTS } from "./AccessGrant.test-support.ts";
import { between, refusedMost, SEED } from "./CodeHost.test-support.ts";
import * as CodeHostSettings from "./Settings.ts";

const decode = (input: number | string) =>
  Schema.decodeUnknownEffect(CodeHostSettings.listMost.schema)(input).pipe(Effect.exit);

const group = SettingGroup.make("demo", ...CodeHostSettings.all);

/** The group's start on an environment held in memory and no file at all. */
const started = (env: Readonly<Record<string, string>>) =>
  group.pipe(
    Effect.provide(
      SettingGroup.layer(group, { version: "1.0.0", repo: "/work" }).pipe(
        Layer.provideMerge(
          Layer.merge(
            Layer.succeed(FileSystem.FileSystem)(
              FileSystem.makeNoop({ exists: () => Effect.succeed(false) }),
            ),
            Path.layer,
          ),
        ),
        Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { ...env } }))),
      ),
    ),
    Effect.exit,
  );

const drawn = Arbitrary.all({ value: between(1, 2_000_000_000) });

// S1. Plant: default to 100; allow 0 (the zero of (u) is accepted); name it `codehost.most`; leave it out of `all`.
it.effect.prop(
  "S1 the setting: codehost.list.most defaults to 500, has a description, takes every whole number from 1 and refuses each refused value, and a group joined with all gives it as most",
  { drawn },
  ({ drawn: { value } }) =>
    Effect.gen(function* () {
      const { listMost } = CodeHostSettings;

      expect(listMost.name).toBe("codehost.list.most");
      expect(Option.getOrUndefined(listMost.default), "500 at first").toBe(500);
      expect(listMost.description?.length ?? 0, "a description").toBeGreaterThan(0);
      expect(CodeHostSettings.all, "the package's settings hold it").toContain(listMost);

      for (const good of [1, 2, 500, value]) {
        expect(Exit.isSuccess(yield* decode(good)), `takes ${good}`).toBe(true);
      }

      for (const [label, bad] of refusedMost(value)) {
        expect(Exit.isFailure(yield* decode(bad)), `refuses ${label}`).toBe(true);
      }

      const defaults = yield* started({});

      expect(
        Exit.isSuccess(defaults) ? defaults.value.most : undefined,
        "a group gives it as most, 500 at first",
      ).toBe(500);

      const set = yield* started({ DEMO_CODEHOST_LIST_MOST: String(value) });

      expect(
        Exit.isSuccess(set) ? set.value.most : undefined,
        "and the value an environment variable gives",
      ).toBe(value);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

const decodeLasts = (input: unknown) =>
  Schema.decodeUnknownExit(CodeHostSettings.grantLasts.schema)(input);

const decodeWider = (input: unknown) =>
  Schema.decodeUnknownExit(CodeHostSettings.grantWider.schema)(input);

// S2. Plant: default to "2 hours"; accept "0 seconds"; leave `grantWider` out of `all`.
it.effect.prop(
  "S2 the grant settings: codehost.grant.lasts defaults to 1 hour, takes duration text above zero and refuses the rest, codehost.grant.wider defaults to false and takes true and false, both are described and in all, and a group gives them as lasts and wider",
  { drawn: Arbitrary.all({ hours: between(1, 1000), wider: Arbitrary.schema(Schema.Boolean) }) },
  ({ drawn: { hours, wider } }) =>
    Effect.gen(function* () {
      const { grantLasts, grantWider } = CodeHostSettings;

      expect([grantLasts.name, grantWider.name]).toEqual([
        "codehost.grant.lasts",
        "codehost.grant.wider",
      ]);
      expect(Option.getOrUndefined(grantLasts.default), "lasts: 1 hour at first").toBe("1 hour");
      expect(Option.getOrUndefined(grantWider.default), "wider: false at first").toBe(false);
      expect(
        [grantLasts.description?.length ?? 0, grantWider.description?.length ?? 0],
        "each is described",
      ).not.toContain(0);
      expect(CodeHostSettings.all, "the package's settings hold both").toEqual(
        expect.arrayContaining([grantLasts, grantWider]),
      );

      for (const good of [...ACCEPTED_LASTS, `${hours} hours`]) {
        expect(Exit.isSuccess(decodeLasts(good)), `lasts takes ${good}`).toBe(true);
      }

      for (const [label, bad] of REFUSED_LASTS) {
        expect(Exit.isFailure(decodeLasts(bad)), `lasts refuses ${label}`).toBe(true);
      }

      expect(
        [true, false].map((each) => Exit.isSuccess(decodeWider(each))),
        "wider takes true and false",
      ).toEqual([true, true]);
      expect(Exit.isFailure(decodeWider("yes")), "and no word").toBe(true);

      const defaults = yield* started({});

      expect(
        Exit.isSuccess(defaults) ? [defaults.value.lasts, defaults.value.wider] : undefined,
        "a group gives them as lasts and wider, the defaults at first",
      ).toEqual(["1 hour", false]);

      const set = yield* started({
        DEMO_CODEHOST_GRANT_LASTS: `${hours} hours`,
        DEMO_CODEHOST_GRANT_WIDER: String(wider),
      });

      expect(
        Exit.isSuccess(set) ? [set.value.lasts, set.value.wider] : undefined,
        "and the values environment variables give",
      ).toEqual([`${hours} hours`, wider]);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// C1 (ticket 2712). Plant: keep codehost's own `Lasts`, a bare `makeFilter` over `Schema.DurationFromString`: `1.5 nanos`
// is taken by codehost only, and `jsonSchema` throws.
it.effect.prop(
  "C1 codehost's lasts is config's duration text: codehost.grant.lasts takes a generated text exactly when Setting.DurationText does, a fraction of a nano, more than three places and more than 15 digits among them, and the editor's JSON Schema of a group joined with all is written for both files",
  { drawn: Arbitrary.all({ hours: between(1, 1000), digit: between(1, 9) }) },
  ({ drawn: { hours, digit } }) =>
    Effect.sync(() => {
      const texts: ReadonlyArray<unknown> = [
        ...ACCEPTED_LASTS,
        ...REFUSED_LASTS.map(([, value]) => value),
        `${hours} hours`,
        `${hours}.${digit} minutes`,
        `0.00${digit} seconds`,
        // (n) a fraction of a nano, which Effect reads above zero.
        `${hours}.${digit} nanos`,
        // (p) more than three places.
        `${hours}.${digit}${digit}${digit}${digit} seconds`,
        // (o) more than 15 digits from the first nonzero one.
        `${hours}${"0".repeat(15)} seconds`,
      ];
      const config = Schema.is(Setting.DurationText);
      const codehost = Schema.is(CodeHostSettings.grantLasts.schema);

      for (const text of texts) {
        expect(codehost(text), JSON.stringify(text)).toBe(config(text));
      }

      for (const file of ["repo", "user"] as const) {
        expect(
          () => SettingGroup.jsonSchema(group, file),
          `the ${file} file's schema`,
        ).not.toThrow();
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
