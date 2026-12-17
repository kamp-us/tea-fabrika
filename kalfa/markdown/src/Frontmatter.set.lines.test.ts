// Ticket 1927: setting values in a Markdown file's frontmatter and keeping every other byte. Law E6 here.
//
// The laws run in five files by law group, so each group runs in its own worker (ticket 2813): Frontmatter.set.test.ts holds E1, E2 and E3
// for classes a to l, and E2 and E3 over the wide cases; Frontmatter.set.values.test.ts E2 and E3 for classes m to v, and E3 under S2, S3
// and S5; Frontmatter.set.body.test.ts E4, E7 and E8; Frontmatter.set.lines.test.ts E6; Frontmatter.set.written.test.ts E5 and E9. Their
// shared helpers are in Frontmatter.set.checks.test-support.ts.
//
// Each plant below is one wrong rule in Frontmatter.ts, run once by hand against a copy of the product and never kept.
import { it } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";
import { Effect } from "effect";

import { answerFrontmatter, labeled, PARTS, runs } from "./Frontmatter.set.checks.test-support.ts";
import * as Support from "./Frontmatter.set.test-support.ts";
import * as Base from "./Frontmatter.test-support.ts";
import * as Frontmatter from "./Frontmatter.ts";

const hasLoneLineFeed = (text: string): boolean => /(?<!\r)\n/u.test(text);

// E6. Plant: write `\n` in new lines whatever the file uses, (o) red.
for (const part of PARTS) {
  it.effect.prop(
    "E6 line breaks: a CRLF file gets only CRLF, and an LF file's frontmatter gets no \\r" +
      ` (part ${part} of ${PARTS.length})`,
    { run: Base.run },
    ({ run }) =>
      Effect.gen(function* () {
        const cases = Support.crlfSets(run);
        const seen = new Set<string>();

        for (const c of cases) {
          const answer = yield* labeled(
            c.name,
            Frontmatter.set(Support.fileText(c.typed, c.body), c.values, Base.S1),
          );

          if (c.typed.fence === "---\r\n") {
            strictEqual(
              hasLoneLineFeed(answer),
              false,
              `${c.name}: a line feed with no carriage return before it`,
            );
          } else {
            strictEqual(
              answerFrontmatter(answer, c.name).includes("\r"),
              false,
              `${c.name}: a carriage return in an LF file`,
            );
          }

          for (const form of c.forms) {
            seen.add(form);
          }
        }

        deepStrictEqual(Support.unreached(seen, ["o"]), [], "classes never checked in this run");
      }),
    runs(67),
  );
}
