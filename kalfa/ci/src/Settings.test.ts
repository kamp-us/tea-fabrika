// A7, the settings of `@kalfa/ci`: `ci.classes`, `ci.slots`, `ci.jobs` and `ci.conflicts`. Each value of the plan's class (a) is read by a group started on a repo file held in memory and
// comes back as it was written, the jobs in the order their table keeps; each value of class (b) stops the start with the key it broke, and each file of (c) stops it as no TOML.
// A11 to A13 (ticket 2804): `ci.jobs` is a table keyed by job name, so its group writes an exact JSON Schema, its list side keeps each name once, and
// every refusal names its rule. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Cause, Effect, Exit, Option, Result, Schema } from "effect";

import {
  acceptedJobs,
  acceptedSettings,
  commandsToml,
  NUMBERED,
  refusedJobs,
  refusedSettings,
  settingsFrom,
  settingsTexture,
  started,
  startedWith,
  tableOrder,
  toTable,
  toToml,
  twinJobs,
} from "./Settings.test-support.ts";
import * as Settings from "./Settings.ts";

/** The one error of a failed start, as the fields a person reads. */
const faultFrom = (exit: Exit.Exit<unknown, SettingGroup.SettingsError>) =>
  Exit.isFailure(exit)
    ? Result.match(Cause.findError(exit.cause), {
        onFailure: () => undefined,
        onSuccess: (error) => ({ tag: error._tag, reason: error.reason, fault: error.fault }),
      })
    : undefined;

const defaultFrom = (name: string): Option.Option<unknown> =>
  Settings.all.find((each) => each.name === name)?.default ?? Option.some("no such setting");

// A7. Plant: refuse a list of five classes (cap the classes at four) or four slots (cap the slots at three): (a) red; drop the distinct check on the classes: (b) red; drop it on the jobs: (b) red;
// let `ci.jobs` hold no counting job: (b) red; give `ci.jobs` a default: red; let a slot count or a conflict bound of 0, -1 or 1.5 through: (b) red; default `ci.slots` to 4: red; give a name
// the other first character's pattern: (b) red; leave a setting out of `all`: red. Ticket 2804: decode the table in sorted name order: (a)'s order breaks, red; take today's list
// shape beside the table: (b)'s list is taken, red.
it.effect.prop(
  "A7 settings: every setting of the plan's (a) is read back as written, ci.jobs from its [ci.jobs] table in the order the table keeps, every one of (b) stops the start invalid with its key named, every file of (c) that writes a job name twice stops it as no TOML, the defaults are the table's, and ci.jobs has none",
  { drawn: settingsTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      expect(
        Settings.all.map((each) => each.name).toSorted(),
        "the four settings, in the group",
      ).toEqual(["ci.classes", "ci.conflicts", "ci.jobs", "ci.slots"]);

      for (const setting of Settings.all) {
        expect(setting.description.length, `${setting.name} has a description`).toBeGreaterThan(0);
      }

      expect(Option.getOrUndefined(defaultFrom("ci.classes")), "the default classes").toEqual([
        "fix",
        "main",
        "normal",
      ]);
      expect(Option.getOrUndefined(defaultFrom("ci.slots")), "the default slots").toBe(5);
      expect(Option.getOrUndefined(defaultFrom("ci.conflicts")), "the default conflicts").toBe(10);
      expect(Option.isNone(defaultFrom("ci.jobs")), "ci.jobs has no default").toBe(true);

      for (const accepted of acceptedSettings(drawn)) {
        const exit = yield* started(toToml(accepted.value));

        expect(Exit.isSuccess(exit), `${accepted.label} is taken`).toBe(true);
        expect(
          Exit.isSuccess(exit) ? exit.value : undefined,
          `${accepted.label} is read back as written`,
        ).toEqual({
          ...accepted.value,
          jobs: tableOrder(accepted.value.jobs),
        });

        if (accepted.label === NUMBERED && Exit.isSuccess(exit)) {
          const names = exit.value.jobs.map((job): string => job.name);

          expect(
            names.indexOf("7"),
            "7, an array index, comes before the names as written",
          ).toBeLessThan(names.indexOf("constructor"));
          expect(
            names.slice(-3),
            "07 and 4294967295 are no array index and keep their written place",
          ).toEqual(["constructor", "07", "4294967295"]);
        }
      }

      const base = settingsFrom(drawn);
      const defaults = yield* started(toToml({ jobs: base.jobs }));

      expect(
        Exit.isSuccess(defaults) ? defaults.value : undefined,
        "a file that sets the jobs only gets the defaults of the rest",
      ).toEqual({
        classes: ["fix", "main", "normal"],
        slots: 5,
        jobs: base.jobs,
        conflicts: 10,
      });

      const none = faultFrom(yield* started(toToml({})));

      expect(none?.reason, "a file with no jobs stops the start").toBe("missing");
      expect(none?.fault, "and names ci.jobs").toContain("ci.jobs");

      for (const refused of refusedSettings(drawn)) {
        const fault = faultFrom(yield* started(toToml(refused.settings)));

        expect(fault?.tag, `${refused.label} stops the start`).toBe("SettingsError");
        expect(fault?.reason, `${refused.label} is an invalid value`).toBe("invalid");
        expect(fault?.fault, `${refused.label} names ${refused.key}`).toContain(refused.key);
      }

      for (const twin of twinJobs(drawn)) {
        const fault = faultFrom(yield* started(toToml({ jobs: twin.jobs })));

        expect(fault?.tag, `(c) ${twin.label} stops the start`).toBe("SettingsError");
        expect(fault?.reason, `(c) ${twin.label} is no TOML`).toBe("syntax");
      }
    }),
  { arbitrary: { runs: 100 } },
);

/** Whether the setting takes a value as a file's JSON form holds it, with a key no schema names refused, as the start reads it. */
const takes = (value: unknown): boolean =>
  Result.isSuccess(
    Schema.decodeUnknownResult(Schema.toCodecJson(Settings.jobs.schema))(value, {
      onExcessProperty: "error",
    }),
  );

const readJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

// A11. Plants: make "at least one counts" a bare filter with no form: `jsonSchema` throws, red; write the rule's form as `{ minProperties: 1 }`:
// ajv takes (b)'s table with none that counts, red; keep today's list with two bare filters: `jsonSchema` throws, red.
it.effect.prop(
  "A11 property: ci.jobs has an exact JSON Schema: for a group of all the settings, SettingGroup.jsonSchema is written for both files, and ajv's 2020-12 validator compiled from it takes { ci: { jobs } } for each table of (a) and each value of (b) exactly when the setting decodes it in the project's file, and never in a personal one",
  { drawn: settingsTexture },
  ({ drawn }) =>
    Effect.sync(() => {
      const group = SettingGroup.make("demo", ...Settings.all);
      const cases = [...acceptedJobs(drawn), ...refusedJobs(drawn)];

      expect(
        acceptedJobs(drawn).every((each) => takes(each.value)),
        "the setting takes every table of (a)",
      ).toBe(true);
      expect(
        refusedJobs(drawn).some((each) => takes(each.value)),
        "and refuses every value of (b)",
      ).toBe(false);

      for (const file of ["repo", "user"] as const) {
        const written = () => SettingGroup.jsonSchema(group, file);

        expect(written, `the ${file} file's schema`).not.toThrow();

        const editor = new Ajv2020({ strict: false }).compile(readJson(written()));

        for (const each of cases) {
          expect(
            editor({ ci: { jobs: each.value } }),
            `${file}: ${each.label}: ${JSON.stringify(each.value)}`,
          ).toBe(file === "repo" && takes(each.value));
        }
      }
    }),
  { arbitrary: { runs: 100 } },
);

const encode = Schema.encodeUnknownResult(Settings.jobs.schema);

// A12. Plant: drop the "each name once" check on the list the app reads: (g) encodes to a table with one name gone, red.
it.effect.prop(
  "A12 property: the list the app reads keeps each job name once: encoding each list of (g), a name twice next to itself, far apart or with two counts, is refused, and encoding each list of (a) gives back its table",
  { drawn: settingsTexture },
  ({ drawn }) =>
    Effect.sync(() => {
      for (const accepted of acceptedSettings(drawn)) {
        const jobs = tableOrder(accepted.value.jobs);
        const encoded = encode(jobs);

        expect(
          Result.isSuccess(encoded) ? encoded.success : undefined,
          `${accepted.label}: its table`,
        ).toEqual(toTable(jobs));
      }

      for (const twin of twinJobs(drawn)) {
        expect(Result.isFailure(encode(twin.jobs)), `(g) ${twin.label}: refused`).toBe(true);
      }
    }),
  { arbitrary: { runs: 100 } },
);

const NO_RULE = "Its schema names no rule.";

// A13. Plant: drop the title and description of `ci.jobs`' schema: a refused table says "names no rule", red. Fix round 1: a description with
// no quoted example: a person who writes `lint.fast` bare gets no hint, red.
it.effect.prop(
  "A13 property: every refusal names its rule: for each setting of the package, each refused value of (b) stops the start with a fault that names the setting and does not say its schema names no rule, and ci.jobs' fault says it is not a table of jobs",
  { drawn: settingsTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const refusals = refusedSettings(drawn);

      for (const setting of Settings.all) {
        expect(
          refusals.some((each) => each.key === setting.name),
          `${setting.name} has a refused value`,
        ).toBe(true);
      }

      for (const refused of refusals) {
        const fault = faultFrom(yield* started(toToml(refused.settings)))?.fault ?? "";

        expect(fault, `${refused.label} names ${refused.key}`).toContain(refused.key);
        expect(fault, `${refused.label} names a rule`).not.toContain(NO_RULE);

        if (refused.key === "ci.jobs") {
          expect(fault, `${refused.label} says what ci.jobs is`).toContain(
            "ci.jobs is not a table of jobs",
          );
          expect(fault, `${refused.label} shows a name with a dot quoted`).toContain(
            '"lint.fast" = {',
          );
        }
      }
    }),
  { arbitrary: { runs: 50 } },
);

// A14 (ticket 4192). Plants: drop the files mark, then the file-only mark, from each setting in turn: a personal file or a variable is read, red.
it.effect.prop(
  "A14 property: the jobs and their commands come from the project's reviewed file alone: a personal file or a variable that names one stops the start, whether or not the project's file sets it",
  { drawn: settingsTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { jobs } = settingsFrom(drawn);
      const commands = Object.fromEntries(jobs.map((job) => [job.name, ["run", job.name]]));
      const repo = toToml({ jobs }) + commandsToml(commands);
      const read = yield* startedWith({ repo });

      expect(Exit.isSuccess(read) ? read.value.jobs : undefined).toEqual(tableOrder(jobs));
      expect(Exit.isSuccess(read) ? read.value.commands : undefined).toEqual(commands);

      const personal = {
        "ci.jobs": toToml({ jobs }),
        "ci.local.commands": commandsToml(commands),
      };

      for (const [name, user] of Object.entries(personal)) {
        const variable = `DEMO_${name.toUpperCase().replaceAll(/[.-]/gu, "_")}`;
        const inFile = faultFrom(yield* startedWith({ repo, user }));
        expect(inFile?.tag, `${name} in a personal file stops the start`).toBe("SettingsError");
        expect(inFile?.fault, `the fault names ${name}`).toContain(name);

        // `scope` refuses the place, whatever the variable holds. Any other reason would mean its value was read.
        const inVariable = faultFrom(yield* startedWith({ repo, env: { [variable]: "{}" } }));
        expect(inVariable?.reason, `${name} in a variable is out of place`).toBe("scope");
        expect(inVariable?.fault, `the fault names ${name}`).toContain(name);
      }

      const none = faultFrom(yield* startedWith({ repo: toToml({ jobs }) }));
      expect(none?.reason, "a file with no commands stops the start").toBe("missing");
      expect(none?.fault).toContain("ci.local.commands");

      for (const refused of [{ lint: [] }, { lint: [""] }, { "li nt": ["x"] }]) {
        const fault = faultFrom(
          yield* startedWith({ repo: toToml({ jobs }) + commandsToml(refused) }),
        );
        expect(fault?.reason, JSON.stringify(refused)).toBe("invalid");
        expect(fault?.fault).toContain("ci.local.commands");
      }
    }),
  { arbitrary: { runs: 100 } },
);
