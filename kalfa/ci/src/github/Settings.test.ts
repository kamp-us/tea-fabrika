// B2, the settings of `@kalfa/ci/github`: `ci.github.workflow`, `ci.github.branch-prefix`, `ci.github.page-size` and `ci.github.lookback`. Each value of the
// plan's class (c) and each default is read by a group started on a repo file held in memory; each value of class (d) and each other refused value stops
// the start with the key it broke. A14 and A15 (ticket 2987): the look-back is one exact pattern, so the group writes its JSON Schema, and every refusal
// names its rule. In memory, on every pull request.
import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Arbitrary, Cause, Effect, Exit, Option, Result, Schema } from "effect";

import {
  badPrefixes,
  boundedRule,
  drawnLookback,
  edgeLookbacks,
  goodPrefixes,
  refusedLookbacks,
  settingsTexture,
  started,
  toToml,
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

// B2. Plant: refuse a prefix with a `/`, so `a/b-c` fails: (c) red; let `a//b` through: (d) red; give `workflow` a default: red; let a page size of 0 or
// 101 through: red; take any text as the look-back: red; take any text Effect reads as a duration as the look-back, so `Infinity` and `-6 hours` pass: red;
// drop the bound of 400 days, so `999999999999999 weeks` passes: red.
it.effect.prop(
  "B2 the settings: every prefix of (c), each drawn value and the table's defaults are read back; each prefix of (d), a page size of 0 or 101, a look-back of six, Infinity, a negative length, one past what a date holds or over 400 days, and a workflow that is no YAML file stop the start naming the key; ci.github.workflow has no default",
  { drawn: settingsTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      expect(
        Settings.all.map((each) => each.name).toSorted(),
        "the four settings, in the group",
      ).toEqual([
        "ci.github.branch-prefix",
        "ci.github.lookback",
        "ci.github.page-size",
        "ci.github.workflow",
      ]);

      for (const setting of Settings.all) {
        expect(setting.description.length, `${setting.name} has a description`).toBeGreaterThan(0);
      }

      expect(
        Option.isNone(defaultFrom("ci.github.workflow")),
        "ci.github.workflow has no default",
      ).toBe(true);

      const workflow = `${drawn.file}${drawn.yml}`;
      const defaults = yield* started(toToml({ workflow }));

      expect(
        Exit.isSuccess(defaults) ? defaults.value : undefined,
        "a file that sets the workflow only gets the table's defaults of the rest",
      ).toEqual({ workflow, branchPrefix: "kalfa-ci", pageSize: 100, lookback: "6 hours" });

      const none = faultFrom(yield* started(toToml({})));

      expect(none?.reason, "a file with no workflow stops the start").toBe("missing");
      expect(none?.fault, "and names ci.github.workflow").toContain("ci.github.workflow");

      const lookback = `${drawn.amount} ${drawn.unit}`;

      for (const prefix of goodPrefixes(drawn.branch)) {
        const exit = yield* started(
          toToml({ workflow, "branch-prefix": prefix, "page-size": drawn.pageSize, lookback }),
        );

        expect(
          Exit.isSuccess(exit) ? exit.value : undefined,
          `(c) ${prefix} and the drawn values are read back as written`,
        ).toEqual({
          workflow,
          branchPrefix: prefix,
          pageSize: drawn.pageSize,
          lookback,
        });
      }

      const refused = [
        ...badPrefixes.map((each) => ({
          label: `(d) ${each.label}`,
          key: "ci.github.branch-prefix",
          file: { workflow, "branch-prefix": each.value },
        })),
        {
          label: "a page size of 0",
          key: "ci.github.page-size",
          file: { workflow, "page-size": 0 },
        },
        {
          label: "a page size of 101",
          key: "ci.github.page-size",
          file: { workflow, "page-size": 101 },
        },
        {
          label: "a look-back of six",
          key: "ci.github.lookback",
          file: { workflow, lookback: "six" },
        },
        // Each of these made list look forward, or die on a date out of range, before the look-back was held to 400 days above zero.
        ...[
          "Infinity",
          "-6 hours",
          "99999999999999999 weeks",
          "999999999999999 weeks",
          "401 days",
          "0 seconds",
        ].map((lookback) => ({
          label: `a look-back of ${lookback}`,
          key: "ci.github.lookback",
          file: { workflow, lookback },
        })),
        {
          label: "a workflow that is no YAML file",
          key: "ci.github.workflow",
          file: { workflow: `${drawn.file}.json` },
        },
        {
          label: "a workflow in a folder",
          key: "ci.github.workflow",
          file: { workflow: `a/${workflow}` },
        },
      ];

      for (const each of refused) {
        const fault = faultFrom(yield* started(toToml(each.file)));

        expect(fault?.tag, `${each.label} stops the start`).toBe("SettingsError");
        expect(fault?.reason, `${each.label} is an invalid value`).toBe("invalid");
        expect(fault?.fault, `${each.label} names ${each.key}`).toContain(each.key);
      }
    }),
  { arbitrary: { runs: 100 } },
);

const readJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const isLookback = Schema.is(Settings.Lookback);

// A14. Plants: keep today's bare filter: `jsonSchema` throws, red; weeks' fraction up to `.143`: `57.143 weeks` taken, red; days' top as
// `400(?:\.\d{1,3})?`: `400.001 days` taken, red; `below` on the limit in place of one less: `400.5 days` taken, red; bound from 401 days: `400.5 days`
// taken, red; drop `0*`: `0400 days` refused, red; a space in place of `\s+`: a tab refused, red; drop `s?`: `1 days` refused, red; leave nanos out
// of the units: `5 nanos` refused, red.
it.effect.prop(
  "A14 property: ci.github.lookback is one exact pattern: Lookback takes each text of (k), (l) and (m) exactly when today's rule does, and for a group of the github settings SettingGroup.jsonSchema is written for both files, and ajv's 2020-12 validator compiled from it takes the look-back in each file exactly when today's rule does",
  { drawn: Arbitrary.array(drawnLookback, { minLength: 1, maxLength: 20 }) },
  ({ drawn }) =>
    Effect.sync(() => {
      const group = SettingGroup.make("demo", ...Settings.all);
      const texts = [...edgeLookbacks, ...refusedLookbacks, ...drawn];

      for (const lookback of texts) {
        expect(isLookback(lookback), `Lookback: ${JSON.stringify(lookback)}`).toBe(
          boundedRule(lookback),
        );
      }

      for (const file of ["repo", "user"] as const) {
        const written = () => SettingGroup.jsonSchema(group, file);

        expect(written, `the ${file} file's schema`).not.toThrow();

        const editor = new Ajv2020({ strict: false }).compile(readJson(written()));

        for (const lookback of texts) {
          const github = file === "repo" ? { workflow: "check.yaml", lookback } : { lookback };

          expect(editor({ ci: { github } }), `${file}: ${JSON.stringify(lookback)}`).toBe(
            boundedRule(lookback),
          );
        }
      }
    }),
  { arbitrary: { runs: 100 } },
);

const NO_RULE = "Its schema names no rule.";

const LOOKBACK_RULE = "ci.github.lookback is not a length of time above zero, at most 400 days";

// A15. Plants: drop `Lookback`'s `.annotate`: `401 days` says "names no rule" and `six` prints the RegExp, red; a title with no description: the
// fault's tail falls back to the issue and prints the RegExp, red.
it.effect.prop(
  "A15 property: every github refusal names its rule: each refused look-back of (m) and the edges past 400 days, and B2's refused workflow, page size and prefix values, stop the start invalid with a fault that names the setting and does not say its schema names no rule; each refused look-back's fault names its rule and prints no RegExp",
  { drawn: settingsTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const workflow = `${drawn.file}${drawn.yml}`;
      const lookbacks = [
        ...refusedLookbacks,
        "400.5 days",
        "400.001 days",
        "57.143 weeks",
        "34560000000000.001 micros",
      ];

      for (const lookback of lookbacks) {
        const fault = faultFrom(yield* started(toToml({ workflow, lookback })));

        expect(fault?.reason, `${lookback} is an invalid value`).toBe("invalid");
        expect(fault?.fault, `${lookback} names its rule`).toContain(LOOKBACK_RULE);
        expect(fault?.fault, `${lookback} prints no pattern`).not.toContain("RegExp");
        expect(fault?.fault, `${lookback} does not say no rule`).not.toContain(NO_RULE);
      }

      const others = [
        ...badPrefixes.map((each) => ({
          key: "ci.github.branch-prefix",
          file: { workflow, "branch-prefix": each.value },
        })),
        { key: "ci.github.page-size", file: { workflow, "page-size": 0 } },
        { key: "ci.github.page-size", file: { workflow, "page-size": 101 } },
        { key: "ci.github.workflow", file: { workflow: `${drawn.file}.json` } },
        { key: "ci.github.workflow", file: { workflow: `a/${workflow}` } },
      ];

      for (const each of others) {
        const fault = faultFrom(yield* started(toToml(each.file)));

        expect(fault?.reason, `${JSON.stringify(each.file)} is an invalid value`).toBe("invalid");
        expect(fault?.fault, `${JSON.stringify(each.file)} names ${each.key}`).toContain(each.key);
        expect(fault?.fault, `${JSON.stringify(each.file)} does not say no rule`).not.toContain(
          NO_RULE,
        );
      }
    }),
  { arbitrary: { runs: 100 } },
);
