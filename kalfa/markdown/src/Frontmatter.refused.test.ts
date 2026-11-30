// Ticket 1926: reading and writing a Markdown file's frontmatter against a Schema. Laws F5 to F8 and F13 here.
//
// The laws run in five files by law group, so each group runs in its own worker (ticket 2813): Frontmatter.test.ts holds F1 under S1
// over the data, F1 over the long fixed pieces, F9 and F10; Frontmatter.split.test.ts F1 under S1 over the bodies, F3 and F4;
// Frontmatter.shapes.test.ts F1 under S2 to S5; Frontmatter.form.test.ts F2, F11, F12 and F2's anchor check; Frontmatter.refused.test.ts
// F5 to F8 and F13. Their shared helpers are in Frontmatter.checks.test-support.ts.
import { expect, it, vi } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";
import { Effect, Predicate, Result, Schema } from "effect";
import { at, missing, runs, tagOrReason, type Failure } from "./Frontmatter.checks.test-support.ts";
import * as Support from "./Frontmatter.test-support.ts";
import * as Frontmatter from "./Frontmatter.ts";

// The error as a BadFrontmatter, or a failed law that names what it was.
const failed = (error: Failure, label: string): Frontmatter.BadFrontmatter =>
  Predicate.isTagged(error, "BadFrontmatter") ? error : expect.unreachable(`${label}: ${error._tag}`);

// ---------------------------------------------------------------------------------------------------------------------

// F5. Plants: parse with logLevel "silent", so the second-document cases succeed, red; report the block's own line, not the file's, red.
it.effect.prop(
  "F5 not YAML: BadFrontmatter syntax, with the file's line, after any number of good lines",
  { run: Support.run },
  ({ run }) =>
    Effect.gen(function* () {
      const variants = Support.dataVariants(run.seeds);
      const counts = [(run.picks[0] ?? 0) % 6, 0, 5];
      const checked: Array<string> = [];

      // Each case takes the next variant, so the cases of one run reach every group: there are more of them than groups.
      for (const [c, count] of counts.entries()) {
        for (const [b, broken] of Support.BROKEN.entries()) {
          const variant = at(variants, c * Support.BROKEN.length + b);
          const data = Support.jsonData(run.json, variant.pools);
          const good = Support.dataLines(data, run.picks[1] ?? 0, Math.max(count, broken.minGood));
          const lines = [...good, ...broken.lines];
          const label = `${broken.name} after ${good.length} good lines of group ${variant.group}`;

          const error = yield* Effect.flip(
            Frontmatter.read(`---\n${lines.join("\n")}\n---\n${variant.body}`, Support.S1),
          );

          checked.push(variant.group);

          strictEqual(tagOrReason(error), "syntax", label);

          const line = failed(error, label).line;

          if (line === undefined) {
            return expect.unreachable(`${label}: no line`);
          }

          strictEqual(line >= 2 && line <= lines.length + 2, true, `${label}: line ${line} is outside the block`);

          if (broken.at !== undefined) {
            strictEqual(line, good.length + 2 + broken.at, label);
          }
        }
      }

      deepStrictEqual(
        missing(
          checked,
          variants.map((variant) => variant.group),
        ),
        [],
        "groups never checked in this run",
      );
    }),
  runs(200),
);

// F6. Plants: drop the Schema.JsonObject step, so `!!set` passes Schema.Unknown, red; drop the key walk, so `1` and `"1"` merge, red;
// call toJS unwrapped, so the alias bomb is a defect, red.
it.effect.prop(
  "F6 YAML that is not data here: BadFrontmatter value, at any depth, even for a Schema that takes any value",
  { run: Support.run },
  ({ run }) =>
    Effect.gen(function* () {
      const variants = Support.dataVariants(run.seeds);
      const depths = [0, (run.picks[1] ?? 0) % 4, (run.picks[2] ?? 0) % 4];
      const checked: Array<string> = [];
      let n = run.picks[0] ?? 0;

      // Each case sits in data of the next variant, so the cases of one run reach every group: there are more of them than groups.
      for (const unread of Support.UNREAD) {
        for (const depth of unread.top ? [0] : depths) {
          const variant = at(variants, n);
          const beside = unread.top ? [] : Support.dataLines(Support.jsonData(run.json, variant.pools), n, 1 + (n % 3));
          const label = `${unread.name} at depth ${depth} in group ${variant.group}`;
          const text = `---\n${Support.nested(depth, unread.lines, beside).join("\n")}\n---\n${variant.body}`;

          n += 1;
          checked.push(variant.group);

          for (const schema of [Support.S1, Schema.Unknown]) {
            const error = yield* Effect.flip(Frontmatter.read(text, schema));

            strictEqual(tagOrReason(error), "value", label);
          }
        }
      }

      deepStrictEqual(
        missing(
          checked,
          variants.map((variant) => variant.group),
        ),
        [],
        "groups never checked in this run",
      );
    }),
  runs(200),
);

// F7. Plants: map every decode failure to `syntax`, red; drop the cause, red.
it.effect.prop(
  "F7 the Schema refuses: BadFrontmatter schema, whose cause is a SchemaError naming the broken field",
  { run: Support.run },
  ({ run }) =>
    Effect.gen(function* () {
      const number = Math.max(2, run.decision.number);

      const word =
        Support.dataVariants(run.seeds)
          .at(0)
          ?.pools.texts.at(0)
          ?.replaceAll(/[^a-z]/gu, "") ?? "w";

      const files = Support.refusedFiles(number, word.length === 0 ? "w" : word);
      const body = "# Body\n";
      const valid = yield* Frontmatter.read(`---\n${files.valid.join("\n")}\n---\n${body}`, Support.S2);

      strictEqual(valid.data.number, number, "the file with no break reads");

      for (const refused of files.broken) {
        const error = yield* Effect.flip(
          Frontmatter.read(`---\n${refused.lines.join("\n")}\n---\n${body}`, Support.S2),
        );

        const bad = failed(error, refused.name);

        strictEqual(bad.reason, "schema", refused.name);
        strictEqual(Schema.isSchemaError(bad.cause), true, `${refused.name}: the cause is a SchemaError`);
        strictEqual(
          String(bad.cause).includes(JSON.stringify(refused.field)),
          true,
          `${refused.name}: names ${refused.field}`,
        );
      }
    }),
  runs(200),
);

// F8. Plant: drop the Schema.JsonObject step on write, so a Date is written as its ISO text, red.
it.prop(
  "F8 write refuses and gives no text: a value the Schema's checks refuse, or that JSON has no word for",
  { run: Support.run },
  ({ run }) => {
    const pools = at(Support.dataVariants(run.seeds), run.picks[0] ?? 0).pools;

    const refusals: ReadonlyArray<readonly [string, string, Result.Result<string, Frontmatter.BadFrontmatter>]> = [
      [
        "an integer field at a fraction",
        "schema",
        Frontmatter.write(
          { data: { ...Support.s2Data(run, pools), number: (run.picks[1] ?? 0) + 0.5 }, body: "" },
          Support.S2,
        ),
      ],
      [
        "a plain Date",
        "value",
        Frontmatter.write({ data: { when: new Date(run.count.when) }, body: "" }, Schema.Struct({ when: Schema.Date })),
      ],
      ...[Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].map(
        (n): readonly [string, string, Result.Result<string, Frontmatter.BadFrontmatter>] => [
          `a number at ${n}`,
          "value",
          // Schema.Unknown holds NaN as Schema.Number would; the editor's diagnostic for Schema.Number is for finite domains.
          Frontmatter.write({ data: { n }, body: "" }, Schema.Struct({ n: Schema.Unknown })),
        ],
      ),
      [
        "an optional field holding undefined",
        "value",
        Frontmatter.write(
          { data: { maybe: undefined }, body: "" },
          Schema.Struct({ maybe: Schema.optional(Schema.String) }),
        ),
      ],
      [
        "a BigInt",
        "value",
        Frontmatter.write(
          { data: { big: BigInt(run.picks[2] ?? 0) }, body: "" },
          Schema.Struct({ big: Schema.BigInt }),
        ),
      ],
    ];

    for (const [name, reason, answer] of refusals) {
      if (Result.isSuccess(answer)) {
        return expect.unreachable(`${name}: wrote ${JSON.stringify(answer.success)}`);
      }

      strictEqual(answer.failure._tag, "BadFrontmatter", name);
      strictEqual(answer.failure.reason, reason, name);
    }
  },
  runs(100),
);

// F13. Plant: parse with yaml's default log level and call toJS before the key walk, so the warning fires, red.
it.effect(
  "scenario: F13 reading prints nothing: a list as a key and an unknown tag fail by value and warn nowhere",
  () =>
    Effect.acquireUseRelease(
      Effect.sync(() => ({
        warning: vi.spyOn(process, "emitWarning").mockImplementation(() => undefined),
        printers: (["log", "info", "warn", "error", "debug", "trace"] as const).map((name) =>
          vi.spyOn(console, name).mockImplementation(() => undefined),
        ),
      })),
      ({ warning, printers }) =>
        Effect.gen(function* () {
          for (const lines of [["? [a]", ": 1"], ["x: !x 1"]]) {
            const error = yield* Effect.flip(Frontmatter.read(`---\n${lines.join("\n")}\n---\n`, Support.S1));

            strictEqual(tagOrReason(error), "value", lines.join(" "));
          }

          strictEqual(warning.mock.calls.length, 0, "process.emitWarning was called");

          for (const printer of printers) {
            strictEqual(printer.mock.calls.length, 0, "a console method was called");
          }
        }),
      ({ warning, printers }) =>
        Effect.sync(() => {
          warning.mockRestore();

          for (const printer of printers) {
            printer.mockRestore();
          }
        }),
    ),
);
