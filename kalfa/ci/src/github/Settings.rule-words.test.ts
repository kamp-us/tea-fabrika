// A16 and A17 (ticket 3040): GitHub settings explain what to fix without changing what start or the editor accepts.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Predicate, Result, Schema } from "effect";

import { BranchPrefix } from "./Branch.ts";
import {
  badPrefixes,
  goodPrefixes,
  settingsTexture,
  started,
  toToml,
} from "./Settings.test-support.ts";
import { Workflow } from "./Settings.ts";

// The rules before the wording changed, independent of the schemas under test.
const WORKFLOW_PATTERN = /^[A-Za-z0-9_.-]+\.ya?ml$/u;
const PREFIX_PATTERN = /^[A-Za-z0-9-]+(?:\/[A-Za-z0-9-]+)*$/u;

const refusedWorkflows = (file: string) => [
  // (w2) Wrong suffix or missing stem.
  "a.json",
  "a.YAML",
  ".yml",
  "",
  // A drawn stem can already end in .yml or .yaml, so end the extensionless case with X.
  ...["foo.yml", file].flatMap((stem) =>
    [".json", ".YAML", "X"].map((suffix) => `${stem}${suffix}`),
  ),
  // (w3) Bad stem or path, with the right suffix.
  ...["/check", " a", "é"].map((end) => `${file}${end}.yml`),
  "dir/check.yaml",
  "a b.yml",
  "é.yml",
  "dir\\check.yaml",
  "check.yaml ",
];

const refusedPrefixes = (part: string) => [
  // (p2) Empty parts; (p3) characters outside the part alphabet.
  ...badPrefixes.map(({ value }) => value),
  "/a",
  `${part}//${part}`,
  ...["/a_b", " a", "é"].map((end) => `${part}${end}`),
  "ok/a_b",
  "a b",
  "é",
];

const rules = [
  {
    key: "workflow",
    line: 2,
    pattern: WORKFLOW_PATTERN,
    notEchoed: "a.json",
    title: "a YAML workflow file name",
    advice: [
      "Before the lowercase .yml or .yaml extension, use one or more ASCII letters, digits, underscores (_), dots (.) or hyphens (-)",
      "Give the file name, not a path, as in check.yaml",
    ],
  },
  {
    key: "branch-prefix",
    line: 3,
    pattern: PREFIX_PATTERN,
    notEchoed: "a//b",
    title: "a branch prefix with one or more nonempty parts",
    advice: [
      "Separate parts with a single slash (/), as in kalfa-ci or build/check-2",
      "Use only ASCII letters, digits and hyphens (-) in each part",
    ],
  },
] as const;

for (const rule of rules) {
  it.effect.prop(
    `A16: Each refusal gives the rule, not the pattern (${rule.key})`,
    { drawn: settingsTexture },
    ({ drawn }) =>
      Effect.gen(function* () {
        const key = `ci.github.${rule.key}`;
        const values =
          rule.key === "workflow"
            ? refusedWorkflows(drawn.file)
            : refusedPrefixes(drawn.branch.part);

        for (const value of values) {
          const file =
            rule.key === "workflow"
              ? { workflow: value }
              : { workflow: "check.yaml", "branch-prefix": value };
          const exit = yield* started(toToml(file));
          const label = `${key}: ${JSON.stringify(value)}`;
          const error = Exit.isFailure(exit)
            ? Result.getOrUndefined(Cause.findError(exit.cause))
            : undefined;

          expect(error, label).toMatchObject({
            _tag: "SettingsError",
            reason: "invalid",
            place: { _tag: "repo", path: ".demo/demo.toml", line: rule.line },
          });
          expect(error?.fault, label).toContain(`${key} is not ${rule.title}`);

          for (const advice of rule.advice) {
            expect(error?.fault, label).toContain(advice);
          }

          for (const hidden of [
            "RegExp",
            rule.pattern.source,
            "Its schema names no rule.",
            rule.notEchoed,
          ]) {
            expect(error?.fault, label).not.toContain(hidden);
          }
        }
      }),
    { arbitrary: { runs: 100 } },
  );
}

const isWorkflow = Schema.is(Workflow);
const isPrefix = Schema.is(BranchPrefix);
const nonText = [5, false, null, {}];

it.effect.prop(
  "A17: Only the words change",
  { drawn: settingsTexture },
  ({ drawn }) =>
    Effect.sync(() => {
      // (w1) Both suffixes and a stem made of just a dot; (p1) one or more parts, with no length limit.
      const workflows = [
        `${drawn.file}.yml`,
        `${drawn.file}.yaml`,
        "A0_.-z.yml",
        "check.yaml",
        "..yml",
      ];
      const prefixes = [
        ...goodPrefixes(drawn.branch),
        "A0/-b",
        "-",
        "a".repeat(201),
        drawn.branch.over,
      ];

      for (const value of [...workflows, ...refusedWorkflows(drawn.file), ...nonText]) {
        expect(isWorkflow(value), `Workflow: ${JSON.stringify(value)}`).toBe(
          Predicate.isString(value) && WORKFLOW_PATTERN.test(value),
        );
      }

      for (const value of [...prefixes, ...refusedPrefixes(drawn.branch.part), ...nonText]) {
        expect(isPrefix(value), `BranchPrefix: ${JSON.stringify(value)}`).toBe(
          Predicate.isString(value) && PREFIX_PATTERN.test(value),
        );
      }

      expect(Schema.toJsonSchemaDocument(Workflow).schema).toMatchObject({
        pattern: WORKFLOW_PATTERN.source,
      });
      expect(Schema.toJsonSchemaDocument(BranchPrefix).schema).toMatchObject({
        pattern: PREFIX_PATTERN.source,
      });
    }),
  { arbitrary: { runs: 100 } },
);
