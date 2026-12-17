// Ticket 1928: reading a body into a document. Laws M3 for classes g and h, M4 and M5 here.
//
// The laws run in three files by law group, so each group runs in its own worker (ticket 2813): Markdown.test.ts holds M1, M2, M3 for classes
// e and f, and M7; Markdown.blocks.test.ts M3 for classes g and h, M4 and M5; Markdown.places.test.ts M6.
//
// Every property law takes one `run` (see Markdown.test-support.ts) and checks it once per class of input, so each class is reached in every
// run. A law keeps the class ids it checked and fails when one of its classes is not all there, or when a body does not hold what its class says.
// Each plant below is one wrong rule in Markdown.ts, run once by hand against a copy of the product and never kept.
import { expect, it } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";

import * as Support from "./Markdown.test-support.ts";
import { firstTitle, runs, short } from "./Markdown.test-support.ts";
import * as Markdown from "./Markdown.ts";

// M3. Plants, each an exit handler in `parse`'s mdast options that keeps the typed mark in `data`: on strong and emphasis, (e) red; on lists and
// list items, (f) red; on headings, (g) red; on code, (h) red.
// Each class is a law of its own with 300 runs: one law over the four took 30 s of CI's 60 s limit, so a law holds a quarter of a run's parses.
for (const cls of Support.PAIR_CLASSES.slice(2)) {
  it.prop(
    `M3 two typings give one document, class ${cls}: the bodies differ and their documents are equal once every position is removed`,
    { run: Support.run },
    ({ run }) => {
      const seen = new Set<string>();

      for (const pair of Support.typedPairs(run, cls)) {
        const label = `${pair.cls} ${pair.name}`;

        strictEqual(pair.holds, true, `${label}: the two bodies are the same`);
        expect(pair.a, `${label}: the bodies are the same`).not.toBe(pair.b);

        deepStrictEqual(
          Support.withoutPosition(Markdown.parse(pair.a)),
          Support.withoutPosition(Markdown.parse(pair.b)),
          `${label}: ${short(pair.a)} against ${short(pair.b)}`,
        );

        seen.add(pair.cls);
      }

      deepStrictEqual(Support.unreached(seen, [cls]), [], "classes never checked in this run");
    },
    runs(300),
  );
}

// M4. Plants: turn off `codeFenced`, so the fenced `# T` is a heading, (i) red; turn off `codeIndented`, so a four-space `# T` is a heading, (j) red.
it.prop(
  "M4 code is code: a block's lines are one code part's value, and no heading, list, table, quote or thematic break comes from them",
  { run: Support.run },
  ({ run }) => {
    const seen = new Set<string>();

    for (const variant of Support.codeBodies(run)) {
      const label = `${variant.cls} ${variant.name} ${short(variant.body)}`;

      strictEqual(variant.holds, true, `${label}: the body does not hold what its class says`);

      const document = Markdown.parse(variant.body);
      const parts = Support.walk(document).map(({ node }) => node);
      const count = (type: string) => parts.filter((node) => node.type === type).length;

      const values = parts.flatMap((node) => (node.type === "code" ? [node.value] : []));

      deepStrictEqual(values, [variant.lines.join("\n")], `${label}: the code parts' values`);

      for (const type of ["heading", "table", "thematicBreak"]) {
        strictEqual(count(type), 0, `${label}: a ${type} came from the block`);
      }

      strictEqual(count("list"), variant.lists, `${label}: lists`);
      strictEqual(count("blockquote"), variant.quotes, `${label}: block quotes`);

      seen.add(variant.cls);
    }

    deepStrictEqual(
      Support.unreached(seen, Support.CODE_REQUIRED),
      [],
      "classes never checked in this run",
    );
  },
  runs(300),
);

// M5. Plants: turn off `setextUnderline`, so a setext title is a paragraph, (k) red; turn off `codeFenced`, so `# fake` comes first, (l) red;
// turn off `codeIndented`, so `    # fake` is a heading, (m) red.
it.prop(
  "M5 the first level-one heading, from the document alone: the first such child of the root has the answer's text, or there is none",
  { run: Support.run },
  ({ run }) => {
    const seen = new Set<string>();

    for (const variant of Support.headingBodies(run)) {
      const label = `${variant.cls} ${variant.name} ${short(variant.body)}`;

      strictEqual(variant.holds, true, `${label}: the body does not hold what its class says`);

      const title = firstTitle(Markdown.parse(variant.body));

      strictEqual(title === undefined ? undefined : Support.plain(title), variant.answer, label);

      seen.add(variant.cls);
    }

    deepStrictEqual(
      Support.unreached(seen, Support.HEADING_REQUIRED),
      [],
      "classes never checked in this run",
    );
  },
  runs(300),
);
