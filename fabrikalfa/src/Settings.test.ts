// The laws of fabrikalfa's settings: a valid file carries to the Worker whole, through the snapshot the deploy takes and the start the Worker
// makes from it, and a broken file stops the start naming the setting at fault. The file is held in memory (laws.test-support.ts).
import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Array as Arr, Cause, Effect, Exit, Option } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as Law from "./laws.test-support.ts";
import * as Settings from "./Settings.ts";

const runs = (fast: number, full: number) => ({ arbitrary: { runs: runsFor({ fast, full }), seed: Law.SEED } });

/** (m+) A valid settings file: one to three askers, rows of theirs on the drawn repositories, and the app's fetcher row. */
const valid = Arbitrary.all({
  appId: Law.appId,
  askers: Law.askers,
  rows: Arbitrary.array(
    Arbitrary.all({ who: Law.pick([0, 1, 2]), action: Law.pick(Law.ACTIONS), repository: Law.pick(Law.REPOSITORIES) }),
    { minLength: 0, maxLength: 6 },
  ),
}).pipe(
  Arbitrary.map(({ appId, askers, rows }): Law.SettingsFile => ({
    appId,
    askers,
    rows: [
      ...rows.map(({ who, action, repository }) =>
        Law.holds(Arr.getUnsafe(askers, who % askers.length).name, action, repository),
      ),
      Law.FETCHER,
    ],
  })),
);

/** The values and origins of the group, started from files, and again from the snapshot the start gave. */
const both = (text: string) =>
  Effect.gen(function* () {
    const read = Effect.all({ values: Settings.group, origins: SettingGroup.origins(Settings.group) });
    const fromFile = yield* Effect.all({ read, snapshot: Settings.snapshot }).pipe(
      Effect.provide(Law.settingsLayer(text)),
    );
    const fromSnapshot = yield* read.pipe(Effect.provide(Settings.fromSnapshot(fromFile.snapshot)));

    return { fromFile: fromFile.read, fromSnapshot };
  }).pipe(Effect.provide(Digest.layerWebCrypto));

// Plants: the Worker starts a group that leaves out `relationships`; the snapshot is parsed into another group.
it.effect.prop(
  "S1: a valid settings file, started from the file, snapshotted as JSON and started again from the snapshot, gives the same values and origins",
  { file: valid },
  ({ file }) =>
    Effect.gen(function* () {
      const { fromFile, fromSnapshot } = yield* both(Law.tomlOf(file));

      expect(fromSnapshot).toEqual(fromFile);
      expect(fromFile.values.id).toBe(file.appId);
      expect(fromFile.values.askers.map((asker) => asker.name)).toEqual(file.askers.map((asker) => asker.name));
      expect(fromFile.values.relationships).toEqual(file.rows);
    }),
  runs(20, 100),
);

/** (m) The ways a settings file breaks, each with the setting the stop must name. */
const broken = (file: Law.SettingsFile, bad: { readonly id: number; readonly name: string }) => {
  const first = Arr.getUnsafe(file.askers, 0);

  return [
    { why: "no App id", setting: "github-app.id", text: Law.tomlOf(file, { appId: null }) },
    { why: "an App id of 0 or less", setting: "github-app.id", text: Law.tomlOf(file, { appId: String(bad.id) }) },
    {
      why: "two askers of one name",
      setting: "askers",
      text: Law.tomlOf({ ...file, askers: [...file.askers, { ...first, binding: `${first.binding}_TWO` }] }),
    },
    {
      why: "an asker name that is not a word",
      setting: "askers",
      text: Law.tomlOf({ ...file, askers: [{ ...first, name: bad.name }] }),
    },
    {
      why: "a relation the model lacks",
      setting: "relationships",
      text: Law.tomlOf({ ...file, rows: [{ ...Law.FETCHER, relation: "owner" }] }),
    },
    {
      why: "a subject type the relation does not list",
      setting: "relationships",
      text: Law.tomlOf({ ...file, rows: [{ ...Law.holds(first.name, "read", "o/r"), subject: "app:fabrikalfa" }] }),
    },
  ];
};

// Plants: give `github-app.id` a default; drop the check that askers' names differ.
it.effect.prop(
  "S2: a settings file with no App id, an id of 0 or less, two askers of one name, an asker name that is no word, or a row the model refuses stops the start with a SettingsError naming the setting",
  {
    file: valid,
    id: Arbitrary.schema(Law.nonPositive),
    name: Law.pick(["Owner", "-owner", "owner-", "own--er", "own er", "1owner", "", "own_er"]),
  },
  ({ file, id, name }) =>
    Effect.gen(function* () {
      for (const each of broken(file, { id, name })) {
        const exit = yield* Settings.group.pipe(Effect.provide(Law.settingsLayer(each.text)), Effect.exit);
        const error = Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

        expect(error, each.why).toBeInstanceOf(SettingGroup.SettingsError);
        expect(error?.message, each.why).toContain(each.setting);
      }
    }),
  runs(20, 100),
);
