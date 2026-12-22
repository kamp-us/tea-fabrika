// Ticket 2989, kalfa/config: X5 to X9 of the approved plan (.kalfa/quests/config-schema-claim-PLAN.md), for
// `JsonSchema.rule` and the writer's trust test. Written before the code.
//
// What the code does, as these laws hold it to (the plan's "The shape"):
// - `JsonSchema.rule(type, form, annotations)` is a check written as JSON Schema: the start runs `form` with ajv, and
//   the editor's JSON Schema holds `form`, so the two take exactly the same values (X5, X9).
// - The writer trusts a check's form only when Effect wrote it beside its own check or a rule made it, and a group of
//   checks is written by its members. Any other hand form makes `jsonSchema` throw, naming `JsonSchema.rule` (X6, X7).
// - A rule on a node of another type than its own is refused too (X8).
// They run in memory on every pull request; ajv stands for the editor, as ci's A11 does.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Schema } from "effect";

import { Setting, SettingGroup } from "./index.ts";
import {
  CLAIM_CLASSES,
  type ClaimClass,
  claims,
  documentOf,
  EFFECT_CHECK_CLASSES,
  type EffectCheckClass,
  editorFor,
  effectChecks,
  FILES,
  groupOf,
  MISPLACED_CLASSES,
  type MisplacedClass,
  misplaced,
  PLACE_CLASSES,
  type PlaceClass,
  POINTER_CLASSES,
  type PointerClass,
  pointing,
  placed,
  pool,
  Reach,
  RULE_CLASSES,
  type RuleClass,
  RuleDraw,
  ruledTree,
  rules,
  startAccepts,
  startedWith,
} from "./JsonSchema.test-support.ts";
import * as JsonSchema from "./JsonSchema.ts";
import { refusal } from "./SettingGroup.snapshot.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }) } };

const LOOSENED = "A setting's schema cannot be written as JSON Schema without loosening it.";

// ---------------------------------------------------------------------------------------------
// X5, a rule's start and editor take the same values
// ---------------------------------------------------------------------------------------------

// Plants: make the string rule's check a hand predicate, `(s) => s.length <= n`: (b)'s astral texts split the two, red;
// write `{}` in place of `form`: the editor takes (b)'s refused values, red.
it.effect.prop(
  "X5 a rule's start and editor agree: for each rule of (a) in a group, `jsonSchema` is written for both files, and ajv compiled from the written file takes the setting's value exactly when the start's strict check takes it, for each value of (b) on both sides of the rule's line",
  { draw: RuleDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const reach = new Reach<RuleClass>(RULE_CLASSES);

      for (const rule of rules(draw)) {
        const group = groupOf(draw, rule.schema);

        for (const file of FILES) {
          const written = () => SettingGroup.jsonSchema(group, file);

          expect(written, `${rule.id}: the ${file} file's schema`).not.toThrow();

          const editor = editorFor(written());

          for (const each of rule.values) {
            const label = `${rule.id} in the ${file} file: ${each.label}: ${JSON.stringify(each.value)}`;
            const document = documentOf(draw, each.value);
            const start = yield* startAccepts(group, file, document);

            // The start is the oracle, and it says what the class says, so a law that always agreed would hold nothing.
            expect(start, `${label}: the start`).toBe(each.accepted);
            expect(editor(document), `${label}: the editor`).toBe(start);
          }
        }

        reach.mark(rule.id);
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// X6, a hand claim is never written
// ---------------------------------------------------------------------------------------------

// Plants: trust any writer that answers an object, as before this ticket: the ticket's lie is written, red; trust a
// group's own form: (c)'s group with a hand form is written, red. Fix round 1: trust any id, not only Effect's: `own-id`
// is written, red; write a rule whatever its node encodes: the three encoded rules are written, red. Fix round 2: look
// for an encoding without following a suspended node: `rule-over-suspended-encoded-field` is written, red.
it.prop(
  "X6 a hand claim is never written: each hand claim of (c), at each place of (d), makes `jsonSchema` throw for both files, saying the schema cannot be written without loosening it and naming `JsonSchema.rule`",
  { draw: RuleDraw },
  ({ draw }) => {
    const reach = new Reach<ClaimClass | PlaceClass>([...CLAIM_CLASSES, ...PLACE_CLASSES]);

    for (const claim of claims()) {
      for (const place of PLACE_CLASSES) {
        const group = SettingGroup.make(draw.app, ...placed(draw, place, claim.schema));

        for (const file of FILES) {
          let thrown: unknown = undefined;

          try {
            SettingGroup.jsonSchema(group, file);
          } catch (error) {
            thrown = error;
          }

          const label = `${claim.id} at ${place} in the ${file} file`;

          expect(thrown, `${label}: throws`).toBeInstanceOf(Error);
          expect(thrown instanceof Error ? thrown.message : "", `${label}: its message`).toMatch(
            new RegExp(`^${LOOSENED.replaceAll(".", "\\.")} .*JsonSchema\\.rule`, "su"),
          );
        }

        reach.mark(claim.id, place);
      }
    }

    reach.done();
  },
  check,
);

// ---------------------------------------------------------------------------------------------
// X7, Effect's own exact checks are written, alone and in a group with no form
// ---------------------------------------------------------------------------------------------

type Grouping = "alone" | "grouped";

// Plants: refuse any form a rule did not make: Effect's checks throw, red; keep refusing a group with no form of its
// own: `isInt32` throws, red; trust a group's members without reading them: (c)'s group holding a hand claim is
// written, X6 red.
it.effect.prop(
  "X7 Effect's own exact checks are written: each check of (e), alone and as the one member of a group with no form of its own, is written for both files, and ajv over the written file agrees with the start for each value of its node's type, taking some and refusing some",
  { draw: RuleDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const reach = new Reach<EffectCheckClass | Grouping>([
        ...EFFECT_CHECK_CLASSES,
        "alone",
        "grouped",
      ]);

      for (const grouping of ["alone", "grouped"] as const) {
        for (const each of effectChecks(draw, grouping === "grouped")) {
          const group = groupOf(draw, each.schema);

          for (const file of FILES) {
            const label = `${each.id}, ${grouping}, in the ${file} file`;
            const written = () => SettingGroup.jsonSchema(group, file);

            expect(written, `${label}: written`).not.toThrow();

            const editor = editorFor(written());
            const answers: Array<boolean> = [];

            for (const value of pool(draw, each.node)) {
              const document = documentOf(draw, value);
              const start = yield* startAccepts(group, file, document);

              expect(editor(document), `${label}: ${JSON.stringify(value)}`).toBe(start);
              answers.push(start);
            }

            expect(answers, `${label}: the start takes some value`).toContain(true);
            expect(answers, `${label}: the start refuses some value`).toContain(false);
          }

          reach.mark(each.id, grouping);
        }
      }

      reach.done();
    }),
  // Each run already reaches every check of (e) both ways, 48 schemas compiled by ajv; a draw moves only the values.
  { arbitrary: { runs: runsFor({ fast: 10, full: 30 }) } },
);

// ---------------------------------------------------------------------------------------------
// X8, a rule on a node of another type is refused
// ---------------------------------------------------------------------------------------------

// Plant: let the rule's writer answer `form` for any type: written, red.
it.prop(
  "X8 a rule on a node of another type is refused: each rule of (f), on a node whose JSON type is not the rule's own, makes `jsonSchema` throw for both files",
  { draw: RuleDraw },
  ({ draw }) => {
    const reach = new Reach<MisplacedClass>(MISPLACED_CLASSES);

    for (const each of misplaced(draw)) {
      const group = groupOf(draw, each.schema);

      for (const file of FILES) {
        expect(
          () => SettingGroup.jsonSchema(group, file),
          `${each.id} in the ${file} file`,
        ).toThrow(LOOSENED);
      }

      reach.mark(each.id);
    }

    reach.done();
  },
  check,
);

// ---------------------------------------------------------------------------------------------
// X9, a refusal by a rule names what the rule wants
// ---------------------------------------------------------------------------------------------

const NO_RULE = "Its schema names no rule.";

// Plant: drop `annotations` from the filter `rule` makes: the refusal says its schema names no rule, red.
it.effect.prop(
  "X9 a refusal by a rule names what it wants: for each rule of (a), each value of (b) of the node's type that the rule refuses, set in the repo file, stops the start `invalid`, naming the setting and the rule's `expected`, never saying its schema names no rule",
  { draw: RuleDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const reach = new Reach<RuleClass>(RULE_CLASSES);

      for (const rule of rules(draw)) {
        const group = groupOf(draw, rule.schema);

        for (const each of rule.values.filter((value) => value.typed && !value.accepted)) {
          const refused = refusal(yield* startedWith(draw, group, each.value));
          const label = `${rule.id}: ${each.label}`;

          expect(refused.reason, label).toBe("invalid");
          expect(refused.message, `${label}: the setting`).toContain(`${draw.table}.${draw.key}`);
          expect(refused.message, `${label}: the rule`).toContain(`Expected ${rule.expected}.`);
          expect(refused.message, `${label}: a rule is named`).not.toContain(NO_RULE);
          reach.mark(rule.id);
        }
      }

      reach.done();
    }),
  { arbitrary: { runs: runsFor({ fast: 10, full: 50 }) } },
);

// ---------------------------------------------------------------------------------------------
// X11, a rule's form points nowhere outside itself (fix round 1)
// ---------------------------------------------------------------------------------------------

// Plant: let `rule` take any form ajv compiles: a `$ref` to the form's own `$defs` is made, and written into a file
// ajv cannot resolve, red.
it.prop(
  "X11 a rule's form holds no pointer: a form holding any key of (g), `$ref`, `$dynamicRef`, `$id`, `$anchor` or `$defs`, at its top or nested, makes `JsonSchema.rule` throw when the rule is made",
  { draw: RuleDraw },
  ({ draw }) => {
    const reach = new Reach<PointerClass | "top" | "nested">([...POINTER_CLASSES, "top", "nested"]);

    for (const nested of [false, true]) {
      for (const each of pointing(draw, nested)) {
        expect(
          () => JsonSchema.rule<string>("string", each.form, { expected: "a short text" }),
          `${each.id}, ${nested ? "nested" : "top"}`,
        ).toThrow();
        reach.mark(each.id, nested ? "nested" : "top");
      }
    }

    reach.done();
  },
  check,
);

// ---------------------------------------------------------------------------------------------
// X12, a rule over a recursive schema is written (fix round 2)
// ---------------------------------------------------------------------------------------------

// Plant: follow a suspended node's thunk with no `seen` guard: the recursive tree never ends, a stack overflow, red.
it.prop(
  "X12 a rule over a recursive schema with no encoding is written: a rule on a tree that holds itself through `Schema.suspend`, alone and inside a struct, is written for both files, so the search for an encoding ends on a schema that refers to itself",
  { draw: RuleDraw },
  ({ draw }) => {
    const name = `${draw.table}.${draw.key}`;
    const tree = ruledTree(draw);
    const settings = [
      Setting.make(name, tree).pipe(Setting.withDescription("A tree.")),
      Setting.make(name, Schema.Struct({ inner: tree })).pipe(
        Setting.withDescription("A tree in a struct."),
      ),
    ];

    for (const setting of settings) {
      const group = SettingGroup.make(draw.app, setting);

      for (const file of FILES) {
        expect(
          () => SettingGroup.jsonSchema(group, file),
          `${setting.description} in the ${file} file`,
        ).not.toThrow();
      }
    }
  },
  check,
);
