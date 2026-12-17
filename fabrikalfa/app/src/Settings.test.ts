// The laws of fabrikalfa's settings: a valid file carries to the Worker whole, through the snapshot the deploy takes and the start the Worker
// makes from it, and a broken file stops the start naming the setting at fault. Generated files are held in memory (laws.test-support.ts).
import { readFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Array as Arr, Cause, Effect, Exit, Option } from "effect";
import * as Digest from "effect/crypto/Digest";

import * as Law from "./laws.test-support.ts";
import * as Settings from "./Settings.ts";

const runs = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: Law.SEED },
});

/** (m+) A valid settings file: one to three askers, rows of theirs on the drawn repositories, and the app's fetcher row. */
const valid = Arbitrary.all({
  appId: Law.appId,
  askers: Law.askers,
  rows: Arbitrary.array(
    Arbitrary.all({
      who: Law.pick([0, 1, 2]),
      action: Law.pick(Law.ACTIONS),
      repository: Law.pick(Law.REPOSITORIES),
    }),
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
    const read = Effect.all({
      values: Settings.group,
      origins: SettingGroup.origins(Settings.group),
    });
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
      expect(fromFile.values.askers.map((asker) => asker.name)).toEqual(
        file.askers.map((asker) => asker.name),
      );
      expect(fromFile.values.relationships).toEqual(file.rows);
    }),
  runs(20, 100),
);

it.effect(
  "S scenario: the repository file and Worker snapshot carry only the owner pusher row",
  () =>
    Effect.gen(function* () {
      const file = readFileSync(new URL("../.fabrikalfa/fabrikalfa.toml", import.meta.url), "utf8");
      const { fromFile, fromSnapshot } = yield* both(file);
      const expected = [
        { subject: "asker:owner", relation: "pusher", object: "repository:kamp-us/tea-fabrika" },
      ];

      expect(fromFile.values.relationships.filter(({ relation }) => relation === "pusher")).toEqual(
        expected,
      );
      expect(
        fromSnapshot.values.relationships.filter(({ relation }) => relation === "pusher"),
      ).toEqual(expected);
    }),
);

/** (m) The ways a settings file breaks, each with the setting the stop must name. */
const broken = (file: Law.SettingsFile, bad: { readonly id: number; readonly name: string }) => {
  const first = Arr.getUnsafe(file.askers, 0);

  return [
    { why: "no App id", setting: "github-app.id", text: Law.tomlOf(file, { appId: null }) },
    {
      why: "an App id of 0 or less",
      setting: "github-app.id",
      text: Law.tomlOf(file, { appId: String(bad.id) }),
    },
    {
      why: "two askers of one name",
      setting: "askers",
      text: Law.tomlOf({
        ...file,
        askers: [...file.askers, { ...first, binding: `${first.binding}_TWO` }],
      }),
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
      text: Law.tomlOf({
        ...file,
        rows: [{ ...Law.holds(first.name, "read", "o/r"), subject: "app:fabrikalfa" }],
      }),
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
        const exit = yield* Settings.group.pipe(
          Effect.provide(Law.settingsLayer(each.text)),
          Effect.exit,
        );
        const error = Exit.isFailure(exit)
          ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
          : undefined;

        expect(error, each.why).toBeInstanceOf(SettingGroup.SettingsError);
        expect(error?.message, each.why).toContain(each.setting);
      }
    }),
  runs(20, 100),
);

/** The app's own settings, each as the environment and the user file would write a value of it that would start if it were read. */
const OWN = (file: Law.SettingsFile) => {
  const asker = Arr.getUnsafe(file.askers, 0);
  const row = Law.holds(asker.name, "read", "o/r");

  return [
    {
      setting: "github-app.id",
      variable: "FABRIKALFA_GITHUB_APP_ID",
      env: String(file.appId + 1),
      user: `[github-app]\nid = ${file.appId + 1}\n`,
      repo: Law.tomlOf(file, { appId: null }),
      read: (values: Settings.Values) => values.id,
      kept: file.appId,
    },
    {
      setting: "askers",
      variable: "FABRIKALFA_ASKERS",
      env: JSON.stringify([{ name: asker.name, "token-sha256": "ASKER_OTHER_SHA256" }]),
      user: `[[askers]]\nname = ${JSON.stringify(asker.name)}\ntoken-sha256 = "ASKER_OTHER_SHA256"\n`,
      repo: Law.tomlOf(file, { omit: ["askers"] }),
      read: (values: Settings.Values) => values.askers.map((each) => each["token-sha256"]),
      kept: file.askers.map((each) => each.binding),
    },
    {
      setting: "relationships",
      variable: "FABRIKALFA_RELATIONSHIPS",
      env: JSON.stringify([row]),
      user: `[[relationships]]\nsubject = ${JSON.stringify(row.subject)}\nrelation = "reader"\nobject = ${JSON.stringify(row.object)}\n`,
      repo: Law.tomlOf(file, { omit: ["relationships"] }),
      read: (values: Settings.Values) => values.relationships,
      kept: file.rows,
    },
  ] as const;
};

// Plants: drop `Setting.fileOnly` from `askers` or `relationships` (the environment's value is read); drop `Setting.files(["repo"])` (the user
// file's value is read).
it.effect.prop(
  "S3: the App id, the askers and the relationships come from the repo file only: a variable naming one stops the start for its place, and a value in the user file stops the start or is never read, whether the repo file holds one or not",
  { file: valid },
  ({ file }) =>
    Effect.gen(function* () {
      for (const own of OWN(file)) {
        for (const [where, options] of [
          ["the environment", { env: { [own.variable]: own.env } }],
          ["the user file", { user: own.user }],
        ] as const) {
          // With no value in the repo file, the other source's value must not start the app.
          const alone = yield* Settings.group.pipe(
            Effect.provide(Law.settingsLayer(own.repo, options)),
            Effect.exit,
          );

          expect(Exit.isFailure(alone), `${own.setting} from ${where} alone`).toBe(true);

          // A variable is refused for where it is, whatever its text: a list cannot be written in one, so a failed decode proves nothing.
          if (where === "the environment") {
            const error = Exit.isFailure(alone)
              ? Option.getOrUndefined(Cause.findErrorOption(alone.cause))
              : undefined;

            expect(error?.message, `${own.setting} from ${where}`).toContain(
              `${own.variable}: ${own.setting} may be set only in`,
            );
          }

          // Beside the repo file's value, it stops the start or is never read.
          const beside = yield* Settings.group.pipe(
            Effect.provide(Law.settingsLayer(Law.tomlOf(file), options)),
            Effect.exit,
          );

          if (Exit.isSuccess(beside)) {
            expect(
              own.read(beside.value),
              `${own.setting} from ${where} beside the repo's`,
            ).toEqual(own.kept);
          }
        }
      }
    }),
  runs(10, 50),
);
