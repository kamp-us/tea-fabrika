// Ticket 1928: reading a body into a document. Law M6 here.
//
// The laws run in three files by law group, so each group runs in its own worker (ticket 2813): Markdown.test.ts holds M1, M2, M3 for classes
// e and f, and M7; Markdown.blocks.test.ts M3 for classes g and h, M4 and M5; Markdown.places.test.ts M6.
//
// Every property law takes one `run` (see Markdown.test-support.ts) and checks it once per class of input, so each class is reached in every
// run. A law keeps the class ids it checked and fails when one of its classes is not all there, or when a body does not hold what its class says.
// Each plant below is one wrong rule in Markdown.ts, run once by hand against a copy of the product and never kept.
import { it } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";

import * as Base from "./Frontmatter.test-support.ts";
import * as Support from "./Markdown.test-support.ts";
import { runs, short } from "./Markdown.test-support.ts";
import * as Markdown from "./Markdown.ts";

// M6. Plants: turn each tab into four spaces before reading, (d) red; drop a leading `---` line before reading, as if it were a fence, (n) red;
// turn each `\r\n` into `\n` before reading, (o) red; turn a leading U+FEFF into a space before reading, so it is counted, (p) red.
it.prop(
  "M6 a part's place in the file: its line plus the line endings before the body, its column, its offset plus the length before it, plus one for U+FEFF",
  { run: Support.run },
  ({ run }) => {
    const seen = new Set<string>();

    for (const variant of Support.placedFiles(run)) {
      const label = `${variant.cls} ${variant.name} ${short(variant.file)}`;

      strictEqual(variant.holds, true, `${label}: the file does not hold what its class says`);

      // The README's rule: the text before the body is the file less the body, since the body is the end of the file byte for byte.
      const before = variant.file.slice(0, variant.file.length - variant.body.length);
      const bom = variant.body.startsWith(Base.BOM) ? 1 : 0;
      const lines = Support.endings(before);
      const document = Markdown.parse(variant.body);

      for (const { node } of Support.walk(document)) {
        for (const [which, point] of [
          ["start", node.position?.start],
          ["end", node.position?.end],
        ] as const) {
          if (point === undefined) {
            continue;
          }

          strictEqual(
            point.offset === undefined,
            false,
            `${label}: a ${node.type} ${which} has no offset`,
          );

          const offset = (point.offset ?? 0) + before.length + bom;
          const line = point.line + lines;
          const column = point.column + (bom === 1 && point.line === 1 ? 1 : 0);

          deepStrictEqual(
            { line, column },
            Support.locate(variant.file, offset),
            `${label}: the ${node.type} ${which} at ${point.line}:${point.column}:${point.offset}`,
          );
        }
      }

      seen.add(variant.cls);
    }

    deepStrictEqual(
      Support.unreached(seen, Support.PLACED_REQUIRED),
      [],
      "classes never checked in this run",
    );
  },
  runs(300),
);
