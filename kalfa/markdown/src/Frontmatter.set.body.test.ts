// Ticket 1927: setting values in a Markdown file's frontmatter and keeping every other byte. Laws E4, E7 and E8 here.
//
// The laws run in five files by law group, so each group runs in its own worker (ticket 2813): Frontmatter.set.test.ts holds E1, E2 and E3
// for classes a to l, and E2 and E3 over the wide cases; Frontmatter.set.values.test.ts E2 and E3 for classes m to v, and E3 under S2, S3
// and S5; Frontmatter.set.body.test.ts E4, E7 and E8; Frontmatter.set.lines.test.ts E6; Frontmatter.set.written.test.ts E5 and E9. Their
// shared helpers are in Frontmatter.set.checks.test-support.ts.
//
// Each plant below is one wrong rule in Frontmatter.ts, run once by hand against a copy of the product and never kept.
import { expect, it } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";
import { Effect, Exit, Result, Tracer } from "effect";

import { labeled, PARTS, runs, short, tagOrReason } from "./Frontmatter.set.checks.test-support.ts";
import * as Support from "./Frontmatter.set.test-support.ts";
import * as Base from "./Frontmatter.test-support.ts";
import * as Frontmatter from "./Frontmatter.ts";

// E4. Plant: find the closing fence by the last fence line, not the next, (z) red.
for (const part of PARTS) {
  it.effect.prop(
    "E4 the body for any body: the text after the closing fence is the body byte for byte, and both fence lines are the old ones" +
      ` (part ${part} of ${PARTS.length})`,
    { run: Base.run },
    ({ run }) =>
      Effect.gen(function* () {
        const cases = Support.bodySets(run);
        const seen = new Set<string>();

        for (const c of cases) {
          const answer = yield* labeled(
            c.name,
            Frontmatter.set(Support.fileText(c.typed, c.body), c.values, Base.S1),
          );

          strictEqual(answer.startsWith(c.typed.fence), true, `${c.name}: the opening fence`);
          strictEqual(
            answer.endsWith(`${c.typed.fence}${c.body}`),
            true,
            `${c.name}: the closing fence and the body`,
          );
          strictEqual(
            Frontmatter.split(answer).body,
            c.body,
            `${c.name}: the body by the next fence`,
          );

          for (const form of c.forms) {
            seen.add(form);
          }
        }

        deepStrictEqual(
          Support.unreached(seen, ["z"]),
          [],
          "body groups never checked in this run",
        );
      }),
    runs(100),
  );
}

// E7. Plants: encode after the edit, so a refused value still gives text, (w) red; merge onto the file's raw data without decoding it, so a file S2
// refuses gets text, (w) red; drop the re-read in the check after the edit, so the anchor case answers a text that does not read, (x) red; drop the data check after it (`Equal.equals(reread, ...)`), so two anchors of one name with an alias after each answers a text that reads as other data, (x) red; treat a file with no
// frontmatter as an empty one, (y) red; read a file that is not YAML or not data as an empty map, (y) red again, for the broken and unread files.
it.effect.prop(
  "E7 refusals give no text: a Schema refusal is schema, a change that cannot keep other data is edit, and a bad file is what read says",
  { run: Base.run },
  ({ run }) =>
    Effect.gen(function* () {
      const refused = Support.refusedSets(run);
      const seen = new Set<string>();

      for (const r of refused) {
        const outcome = yield* Effect.result(r.call);

        if (Result.isSuccess(outcome)) {
          return expect.unreachable(
            `${r.form} ${r.name}: gave the text ${short(outcome.success.slice(0, 80))}`,
          );
        }

        const error = outcome.failure;

        const wanted =
          r.expect === "read"
            ? tagOrReason(yield* Effect.flip(Frontmatter.read(r.text, Base.S1)))
            : r.expect;

        strictEqual(tagOrReason(error), wanted, `${r.form} ${r.name}`);
        seen.add(r.form);
      }

      deepStrictEqual(
        Support.unreached(seen, ["w", "x", "y"]),
        [],
        "classes never checked in this run",
      );
    }),
  runs(200),
);

// E8. Plants: call `read` inside `set`, so two spans, red; annotate the set keys on the span, red.
it.effect.prop(
  "E8 the span: set ends exactly one span named markdown.frontmatter.set, on success and on each failure, with no file text in it",
  { run: Base.run },
  ({ run }) =>
    Effect.gen(function* () {
      const traced = Support.tracedSets(run);

      for (const t of traced) {
        const spans: Array<Tracer.NativeSpan> = [];

        const tracer = Tracer.make({
          span(options) {
            const span = new Tracer.NativeSpan(options);

            spans.push(span);

            return span;
          },
        });

        const exit = yield* Effect.exit(t.call).pipe(Effect.withTracer(tracer));

        strictEqual(
          Exit.isSuccess(exit),
          t.name.startsWith("success"),
          `${t.name}: the call's outcome`,
        );
        strictEqual(
          spans.length,
          1,
          `${t.name}: spans made: ${spans.map((span) => span.name).join(", ")}`,
        );

        const span = spans[0] ?? expect.unreachable("a span");

        strictEqual(span.name, "markdown.frontmatter.set", t.name);
        strictEqual(span.status._tag, "Ended", `${t.name}: ended`);

        for (const [attribute, value] of span.attributes) {
          strictEqual(
            `${attribute}=${String(value)}`.includes(t.marker),
            false,
            `${t.name}: attribute ${attribute} holds file text`,
          );
        }

        for (const [event, , attributes] of span.events) {
          strictEqual(
            `${event} ${JSON.stringify(attributes)}`.includes(t.marker),
            false,
            `${t.name}: an event holds file text`,
          );
        }
      }
    }),
  runs(100),
);
